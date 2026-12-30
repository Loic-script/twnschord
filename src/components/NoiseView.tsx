"use client";

import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { DEFAULT_DENOISE, type DenoiseResult, type DenoiseSettings, type HumMode, type TimeRange } from "@/lib/audio/denoise";
import {
  CancelledError,
  cancelDenoise,
  compressedAudioSupported,
  FFMPEG_MEGABYTES,
  forgetMedia,
  loadMedia,
  m4aDownload,
  MAX_MINUTES,
  NeedsFfmpegError,
  peaks,
  readWithFfmpeg,
  runDenoise,
  videoDownload,
  wavDownload,
  type Download,
  type Media,
} from "@/lib/audio/noiseIO";

// Onglet Bruit : on importe un son ou une vidéo, on choisit où et comment réduire le bruit de fond,
// on compare à l'écoute, puis on télécharge le résultat. Tout se passe sur l'appareil.

type Phase = { kind: "empty" } | { kind: "loading"; stage: string; fraction: number | null } | { kind: "ask-ffmpeg"; file: File } | { kind: "ready" };
type Listen = "original" | "clean" | "removed";
type Tool = "zone" | "sample";

interface Clean {
  buffer: AudioBuffer;
  result: DenoiseResult;
  /** Réglages et passages qui ont donné ce résultat : s'ils changent, il faut relancer. */
  key: string;
}

interface Engine {
  ctx: AudioContext;
  gainOriginal: GainNode;
  gainClean: GainNode;
  sources: AudioBufferSourceNode[];
  startedAt: number;
  offset: number;
}

const PRESETS: { label: string; strength: number; sensitivity: number }[] = [
  { label: "Léger", strength: 0.4, sensitivity: 0.3 },
  { label: "Moyen", strength: 0.7, sensitivity: 0.5 },
  { label: "Fort", strength: 0.9, sensitivity: 0.75 },
];

const HUM: { id: HumMode; label: string }[] = [
  { id: "auto", label: "Auto" },
  { id: "50", label: "50 Hz" },
  { id: "60", label: "60 Hz" },
  { id: "off", label: "Non" },
];

const LISTEN: { id: Listen; label: string }[] = [
  { id: "original", label: "Original" },
  { id: "clean", label: "Nettoyé" },
  { id: "removed", label: "Bruit retiré" },
];

/** « 1:05.3 » */
function clock(t: number): string {
  const s = Math.max(0, t);
  const m = Math.floor(s / 60);
  const rest = s - m * 60;
  return `${m}:${rest < 10 ? "0" : ""}${rest.toFixed(1)}`;
}

/** Lit « 1:05.3 », « 65.3 » ou « 65,3 » ; null si illisible. */
function parseClock(text: string): number | null {
  const m = /^\s*(?:(\d+):)?(\d+(?:[.,]\d*)?)\s*$/.exec(text);
  if (!m) return null;
  return (m[1] ? Number(m[1]) * 60 : 0) + Number(m[2].replace(",", "."));
}

/** Ajoute un passage à la liste en fusionnant ceux qui se chevauchent. */
function addRange(list: TimeRange[], range: TimeRange): TimeRange[] {
  const all = [...list, range].sort((a, b) => a.start - b.start);
  const out: TimeRange[] = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r.start <= last.end) last.end = Math.max(last.end, r.end);
    else out.push({ ...r });
  }
  return out;
}

function TimeInput({ value, max, label, onChange }: { value: number; max: number; label: string; onChange: (value: number) => void }) {
  const [text, setText] = useState(clock(value));
  useEffect(() => setText(clock(value)), [value]);
  const commit = () => {
    const parsed = parseClock(text);
    if (parsed === null) setText(clock(value));
    else onChange(Math.max(0, Math.min(max, parsed)));
  };
  return (
    <input
      className="input nz-time"
      inputMode="decimal"
      value={text}
      aria-label={label}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
      }}
    />
  );
}

export default function NoiseView({ active, online }: { active: boolean; online: boolean }) {
  const [phase, setPhase] = useState<Phase>({ kind: "empty" });
  const [error, setError] = useState<string | null>(null);
  const [media, setMedia] = useState<Media | null>(null);
  const [zoneMode, setZoneMode] = useState<"all" | "custom">("all");
  const [zones, setZones] = useState<TimeRange[]>([]);
  const [sample, setSample] = useState<TimeRange | null>(null);
  const [tool, setTool] = useState<Tool>("zone");
  const [settings, setSettings] = useState<DenoiseSettings>(DEFAULT_DENOISE);
  const [clean, setClean] = useState<Clean | null>(null);
  const [work, setWork] = useState<{ label: string; fraction: number | null; cancellable: boolean } | null>(null);
  const [listen, setListen] = useState<Listen>("clean");
  const [playing, setPlaying] = useState(false);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [canM4a, setCanM4a] = useState(false);
  const [drag, setDrag] = useState(false);
  const [draft, setDraft] = useState<TimeRange | null>(null);

  const duration = media?.buffer.duration ?? 0;
  const effectiveZones: TimeRange[] = zoneMode === "all" ? (duration > 0 ? [{ start: 0, end: duration }] : []) : zones;
  const key = JSON.stringify([effectiveZones, sample, settings]);
  const stale = clean !== null && clean.key !== key;

  // ——— Lecture (Web Audio : l'original et le nettoyé tournent ensemble, on choisit lequel s'entend) ———

  const engine = useRef<Engine | null>(null);
  const buffers = useRef<{ original: AudioBuffer | null; clean: AudioBuffer | null }>({ original: null, clean: null });
  const playingRef = useRef(false);
  const position = useRef(0);
  const listenRef = useRef<Listen>(listen);
  const frame = useRef(0);
  const headRef = useRef<HTMLDivElement>(null);
  const timeRef = useRef<HTMLSpanElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);

  useLayoutEffect(() => {
    buffers.current = { original: media?.buffer ?? null, clean: clean?.buffer ?? null };
    listenRef.current = listen;
  });

  const now = () => {
    const e = engine.current;
    if (!e || !playingRef.current) return position.current;
    return Math.min(duration, e.offset + e.ctx.currentTime - e.startedAt);
  };

  const paint = (t: number) => {
    if (headRef.current) headRef.current.style.left = `${duration > 0 ? (t / duration) * 100 : 0}%`;
    if (timeRef.current) timeRef.current.textContent = clock(t);
  };

  const applyGains = (e: Engine) => {
    const hasClean = buffers.current.clean !== null;
    const mode = listenRef.current;
    const original = !hasClean || mode !== "clean" ? 1 : 0;
    // « Bruit retiré » : l'original moins le nettoyé, soit exactement ce que le traitement a enlevé.
    const cleaned = !hasClean ? 0 : mode === "original" ? 0 : mode === "clean" ? 1 : -1;
    e.gainOriginal.gain.setTargetAtTime(original, e.ctx.currentTime, 0.01);
    e.gainClean.gain.setTargetAtTime(cleaned, e.ctx.currentTime, 0.01);
  };

  const stopSources = (e: Engine) => {
    for (const source of e.sources) {
      source.onended = null;
      try {
        source.stop();
      } catch {
        // Déjà arrêtée.
      }
      source.disconnect();
    }
    e.sources = [];
  };

  const tick = () => {
    if (!playingRef.current) return;
    const t = now();
    paint(t);
    const video = videoRef.current;
    if (video && Math.abs(video.currentTime - t) > 0.25) video.currentTime = t;
    frame.current = requestAnimationFrame(tick);
  };

  const pause = () => {
    if (!playingRef.current) return;
    position.current = now();
    playingRef.current = false;
    if (engine.current) stopSources(engine.current);
    cancelAnimationFrame(frame.current);
    videoRef.current?.pause();
    setPlaying(false);
    paint(position.current);
  };

  const playFrom = (t: number) => {
    const { original, clean: cleaned } = buffers.current;
    if (!original) return;
    let e = engine.current;
    if (!e) {
      const ctx = new AudioContext();
      const gainOriginal = ctx.createGain();
      const gainClean = ctx.createGain();
      gainOriginal.connect(ctx.destination);
      gainClean.connect(ctx.destination);
      e = engine.current = { ctx, gainOriginal, gainClean, sources: [], startedAt: 0, offset: 0 };
    }
    void e.ctx.resume();
    stopSources(e);
    const from = t >= original.duration - 0.05 ? 0 : Math.max(0, t);
    const when = e.ctx.currentTime + 0.03;
    const first = e.ctx.createBufferSource();
    first.buffer = original;
    first.connect(e.gainOriginal);
    first.start(when, from);
    e.sources.push(first);
    if (cleaned) {
      const second = e.ctx.createBufferSource();
      second.buffer = cleaned;
      second.connect(e.gainClean);
      second.start(when, from);
      e.sources.push(second);
    }
    first.onended = () => {
      // Fin du son : on revient au début.
      if (engine.current?.sources[0] !== first) return;
      playingRef.current = false;
      position.current = 0;
      cancelAnimationFrame(frame.current);
      videoRef.current?.pause();
      setPlaying(false);
      paint(0);
    };
    e.startedAt = when;
    e.offset = from;
    applyGains(e);
    playingRef.current = true;
    setPlaying(true);
    const video = videoRef.current;
    if (video) {
      video.currentTime = from;
      void video.play().catch(() => {});
    }
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(tick);
  };

  const seek = (t: number) => {
    const to = Math.max(0, Math.min(duration, t));
    position.current = to;
    paint(to);
    if (playingRef.current) playFrom(to);
    else if (videoRef.current) videoRef.current.currentTime = to;
  };

  const toggle = () => (playingRef.current ? pause() : playFrom(position.current));

  // Le son s'arrête quand on quitte l'onglet.
  useEffect(() => {
    if (!active) pause();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Nouveau résultat pendant l'écoute : on enchaîne dessus, au même endroit.
  useEffect(() => {
    if (playingRef.current) playFrom(now());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clean]);

  useEffect(() => {
    if (engine.current) applyGains(engine.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listen, clean]);

  useEffect(
    () => () => {
      cancelAnimationFrame(frame.current);
      void engine.current?.ctx.close();
    },
    [],
  );

  useEffect(
    () => () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    },
    [videoUrl],
  );

  // ——— Fichier ———

  const reset = () => {
    pause();
    position.current = 0;
    forgetMedia();
    setMedia(null);
    setClean(null);
    setZones([]);
    setZoneMode("all");
    setSample(null);
    setTool("zone");
    setVideoUrl(null);
    setError(null);
  };

  const process = async (target: Media, ranges: TimeRange[], noise: TimeRange | null, chosen: DenoiseSettings, resultKey: string) => {
    if (ranges.length === 0) {
      setError("Choisissez au moins un passage à nettoyer.");
      return;
    }
    setError(null);
    setWork({ label: "Nettoyage du son", fraction: 0, cancellable: true });
    try {
      const done = await runDenoise(target.buffer, ranges, noise, chosen, (fraction) => setWork({ label: "Nettoyage du son", fraction, cancellable: true }));
      setClean({ buffer: done.buffer, result: done.result, key: resultKey });
      setListen("clean");
    } catch (err) {
      if (!(err instanceof CancelledError)) setError(err instanceof Error ? err.message : "Le nettoyage a échoué.");
    } finally {
      setWork(null);
    }
  };

  const opened = (next: Media) => {
    setMedia(next);
    setPhase({ kind: "ready" });
    setVideoUrl(next.hasVideo ? URL.createObjectURL(next.file) : null);
    position.current = 0;
    void compressedAudioSupported(next.buffer).then(setCanM4a);
    // Premier passage avec les réglages par défaut : on peut écouter tout de suite.
    const ranges = [{ start: 0, end: next.buffer.duration }];
    void process(next, ranges, null, DEFAULT_DENOISE, JSON.stringify([ranges, null, DEFAULT_DENOISE]));
  };

  const open = async (file: File | undefined, withFfmpeg = false) => {
    if (!file || phase.kind === "loading" || work) return;
    reset();
    setSettings(DEFAULT_DENOISE);
    const onProgress = (fraction: number | null, stage: string) => setPhase({ kind: "loading", stage, fraction });
    setPhase({ kind: "loading", stage: "Ouverture du fichier", fraction: null });
    try {
      opened(withFfmpeg ? await readWithFfmpeg(file, onProgress) : await loadMedia(file, onProgress));
    } catch (err) {
      if (err instanceof NeedsFfmpegError) {
        setPhase({ kind: "ask-ffmpeg", file });
        return;
      }
      setPhase({ kind: "empty" });
      setError(err instanceof Error ? err.message : "Ce fichier n'a pas pu être ouvert.");
    }
  };

  const save = async (kind: "video" | "wav" | "m4a") => {
    if (!media || !clean || work) return;
    const label = kind === "video" ? "Écriture de la vidéo" : kind === "m4a" ? "Écriture du M4A" : "Écriture du WAV";
    setError(null);
    setWork({ label, fraction: kind === "wav" ? null : 0, cancellable: false });
    try {
      // Laisse la barre s'afficher avant un calcul qui occupe la page.
      await new Promise((resolve) => setTimeout(resolve, 40));
      const onProgress = (fraction: number) => setWork({ label, fraction, cancellable: false });
      const file: Download =
        kind === "wav" ? wavDownload(media, clean.buffer) : kind === "m4a" ? await m4aDownload(media, clean.buffer, onProgress) : await videoDownload(media, clean.buffer, onProgress);
      const url = URL.createObjectURL(file.blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = file.fileName;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Le fichier n'a pas pu être écrit.");
    } finally {
      setWork(null);
    }
  };

  // ——— Passages tracés sur l'onde ———

  const waveRef = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; t: number; moved: boolean } | null>(null);

  const timeAt = (clientX: number) => {
    const box = waveRef.current?.getBoundingClientRect();
    if (!box || box.width === 0) return 0;
    return Math.max(0, Math.min(duration, ((clientX - box.left) / box.width) * duration));
  };

  const commitRange = (range: TimeRange) => {
    if (range.end - range.start < 0.2) return;
    if (tool === "sample") {
      setSample(range);
      setTool("zone");
      return;
    }
    setZones((list) => (zoneMode === "all" ? [range] : addRange(list, range)));
    setZoneMode("custom");
  };

  const onWaveDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    press.current = { x: e.clientX, t: timeAt(e.clientX), moved: false };
  };

  const onWaveMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    if (!p) return;
    if (!p.moved && Math.abs(e.clientX - p.x) < 6) return;
    p.moved = true;
    const t = timeAt(e.clientX);
    setDraft({ start: Math.min(p.t, t), end: Math.max(p.t, t) });
  };

  const onWaveUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = press.current;
    press.current = null;
    if (!p) return;
    if (p.moved) {
      const t = timeAt(e.clientX);
      commitRange({ start: Math.min(p.t, t), end: Math.max(p.t, t) });
    } else {
      seek(p.t);
    }
    setDraft(null);
  };

  const onWaveKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 1 : 5;
    if (e.key === "ArrowRight") seek(now() + step);
    else if (e.key === "ArrowLeft") seek(now() - step);
    else if (e.key === "Home") seek(0);
    else if (e.key === "End") seek(duration);
    else if (e.key === " " || e.key === "Enter") toggle();
    else return;
    e.preventDefault();
  };

  // ——— Dessin de l'onde : l'original en pâle, le nettoyé par-dessus en jaune ———

  const canvasRef = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const box = waveRef.current;
    if (!canvas || !box || !media) return;
    const draw = () => {
      const width = Math.max(1, Math.round(box.clientWidth));
      const height = Math.max(1, Math.round(box.clientHeight));
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      canvas.width = width * dpr;
      canvas.height = height * dpr;
      const g = canvas.getContext("2d");
      if (!g) return;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, width, height);
      const bars = Math.floor(width / 3);
      const mid = height / 2;
      // Même échelle pour les deux couches : on voit de combien le bruit a baissé.
      const before = peaks(media.buffer, bars);
      let top = 0;
      for (const v of before) top = Math.max(top, v);
      const scale = 1 / Math.max(top, 0.05);
      const layer = (p: Float32Array, color: string) => {
        g.fillStyle = color;
        for (let k = 0; k < bars; k++) {
          const h = Math.max(1, p[k] * scale * (mid - 2));
          g.fillRect(k * 3, mid - h, 2, 2 * h);
        }
      };
      layer(before, "rgba(238, 245, 242, 0.26)");
      if (clean) layer(peaks(clean.buffer, bars), "rgba(253, 188, 7, 0.9)");
    };
    draw();
    const observer = new ResizeObserver(draw);
    observer.observe(box);
    return () => observer.disconnect();
  }, [media, clean]);

  useEffect(() => {
    if (media) paint(position.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [media]);

  // ——— Affichage ———

  const pct = (t: number) => `${duration > 0 ? (t / duration) * 100 : 0}%`;
  const span = (r: TimeRange) => ({ left: pct(r.start), width: pct(r.end - r.start) });
  const set = (patch: Partial<DenoiseSettings>) => setSettings((s) => ({ ...s, ...patch }));
  const preset = PRESETS.find((p) => p.strength === settings.strength && p.sensitivity === settings.sensitivity);
  const busy = work !== null;

  if (phase.kind === "loading") {
    const percent = phase.fraction === null ? null : Math.round(phase.fraction * 100);
    return (
      <div className="progress" role="status">
        <p className="drop-title">Ouverture</p>
        <div className="progress-bar" data-busy={percent === null}>
          <i style={percent === null ? undefined : { width: `${percent}%` }} />
        </div>
        <div className="progress-text">
          <span>{phase.stage}…</span>
          <span>{percent === null ? "" : `${percent} %`}</span>
        </div>
        <p className="note">Tout se passe sur cet appareil : le fichier n&apos;est envoyé nulle part.</p>
      </div>
    );
  }

  if (phase.kind === "ask-ffmpeg") {
    const ext = /\.([a-z0-9]+)$/i.exec(phase.file.name)?.[1].toUpperCase();
    return (
      <section className="panel nz-ask" aria-labelledby="nz-ask-title">
        <h1 id="nz-ask-title" className="panel-sub">
          Format {ext ? `${ext} ` : ""}à lire avec FFmpeg
        </h1>
        <p>
          « {phase.file.name} » n&apos;est pas lu directement par ce navigateur. Le module FFmpeg sait le lire : environ {FFMPEG_MEGABYTES} Mo à
          télécharger une seule fois, puis gardés sur l&apos;appareil pour servir aussi hors ligne.
        </p>
        {!online && (
          <p className="alert" role="alert">
            Vous êtes hors ligne : connectez-vous une fois pour télécharger le module.
          </p>
        )}
        <div className="nz-actions">
          <button type="button" className="btn btn-primary" disabled={!online} onClick={() => void open(phase.file, true)}>
            Télécharger le module et ouvrir
          </button>
          <button type="button" className="btn" onClick={() => setPhase({ kind: "empty" })}>
            Choisir un autre fichier
          </button>
        </div>
      </section>
    );
  }

  if (!media) {
    return (
      <>
        <label
          className="drop"
          data-drag={drag}
          onDragOver={(e) => {
            e.preventDefault();
            setDrag(true);
          }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDrag(false);
            void open(e.dataTransfer.files[0]);
          }}
        >
          <span className="drop-title">Retirer un bruit de fond</span>
          <span className="note">
            Un son ou une vidéo, quel que soit son format (MP3, WAV, M4A, MP4, MOV, MKV, AVI…), jusqu&apos;à {MAX_MINUTES} minutes. Souffle,
            ventilateur, ronflement électrique, vent : choisissez où le retirer, écoutez avant et après, puis téléchargez le résultat.
          </span>
          <span className="btn btn-primary" aria-hidden="true">
            Parcourir les fichiers
          </span>
          <input
            type="file"
            className="sr-only"
            onChange={(e) => {
              void open(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </label>
        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <p className="note">Le fichier reste sur cet appareil : il n&apos;est jamais envoyé sur Internet.</p>
      </>
    );
  }

  const meta = [
    media.hasVideo ? "Vidéo" : "Son",
    clock(duration).replace(/\.\d$/, ""),
    media.buffer.numberOfChannels === 1 ? "mono" : "stéréo",
    `${(media.buffer.sampleRate / 1000).toLocaleString("fr-FR", { maximumFractionDigits: 1 })} kHz`,
    ...(media.reader === "ffmpeg" ? ["lu par FFmpeg"] : []),
  ].join(" · ");
  const percent = work?.fraction == null ? null : Math.round(work.fraction * 100);
  const result = clean?.result;
  const addAt = Math.min(position.current, Math.max(0, duration - 5));

  return (
    <div className="nz">
      <section className="panel nz-file">
        <div className="nz-file-head">
          <div className="nz-file-name">
            <h1 className="panel-sub">{media.name}</h1>
            <p className="note">{meta}</p>
          </div>
          <label className="btn btn-quiet nz-change" aria-disabled={busy}>
            Changer de fichier
            <input
              type="file"
              className="sr-only"
              disabled={busy}
              onChange={(e) => {
                void open(e.target.files?.[0]);
                e.target.value = "";
              }}
            />
          </label>
        </div>

        {videoUrl && (
          <video
            ref={videoRef}
            className="nz-video"
            src={videoUrl}
            muted
            playsInline
            preload="metadata"
            onClick={toggle}
            // Image illisible ici (AVI, WMV…) : on garde le son seul.
            onError={() => setVideoUrl(null)}
          />
        )}

        <div
          ref={waveRef}
          className="nz-wave"
          data-tool={tool}
          role="slider"
          tabIndex={0}
          aria-label="Position dans le son. Glissez pour choisir un passage."
          aria-valuemin={0}
          aria-valuemax={Math.round(duration)}
          aria-valuenow={Math.round(position.current)}
          aria-valuetext={clock(position.current)}
          onPointerDown={onWaveDown}
          onPointerMove={onWaveMove}
          onPointerUp={onWaveUp}
          onPointerCancel={() => {
            press.current = null;
            setDraft(null);
          }}
          onKeyDown={onWaveKey}
        >
          {effectiveZones.map((z, i) => (
            <span key={`z${i}`} className="nz-zone" style={span(z)} />
          ))}
          {sample && <span className="nz-sample" style={span(sample)} />}
          {draft && <span className={tool === "sample" ? "nz-sample nz-draft" : "nz-zone nz-draft"} style={span(draft)} />}
          <canvas ref={canvasRef} className="nz-canvas" aria-hidden="true" />
          <div ref={headRef} className="nz-head" aria-hidden="true" />
        </div>

        <div className="nz-legend" aria-hidden="true">
          <span>
            <i className="nz-key nz-key-zone" />À nettoyer
          </span>
          {sample && (
            <span>
              <i className="nz-key nz-key-sample" />
              Bruit seul
            </span>
          )}
          <span>
            <i className="nz-key nz-key-clean" />
            Son nettoyé
          </span>
          {tool === "sample" && <strong className="nz-hint">Glissez sur l&apos;onde là où l&apos;on n&apos;entend que le bruit</strong>}
        </div>

        <div className="transport">
          <button type="button" className="play" onClick={toggle} aria-label={playing ? "Pause" : "Écouter"}>
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              {playing ? <path d="M6 5h4v14H6zM14 5h4v14h-4z" /> : <path d="M7 4.5v15l12-7.5z" />}
            </svg>
          </button>
          <div className="nz-transport-info">
            <span className="time">
              <span ref={timeRef}>{clock(0)}</span> / {clock(duration)}
            </span>
            <div className="seg seg-wrap" role="group" aria-label="Ce que l'on entend">
              {LISTEN.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  className={`seg-btn ${listen === l.id ? "is-on" : ""}`}
                  aria-pressed={listen === l.id}
                  disabled={l.id !== "original" && !clean}
                  onClick={() => setListen(l.id)}
                >
                  {l.label}
                </button>
              ))}
            </div>
          </div>
        </div>
        {clean && stale && listen !== "original" && <p className="note">Vous écoutez le résultat précédent : appliquez les réglages pour entendre les nouveaux.</p>}
      </section>

      <section className="panel" aria-labelledby="nz-where">
        <h2 id="nz-where" className="panel-sub">
          Où nettoyer
        </h2>
        <div className="seg" role="group" aria-label="Partie du son à nettoyer">
          <button type="button" className={`seg-btn ${zoneMode === "all" ? "is-on" : ""}`} aria-pressed={zoneMode === "all"} onClick={() => setZoneMode("all")}>
            Tout le fichier
          </button>
          <button
            type="button"
            className={`seg-btn ${zoneMode === "custom" ? "is-on" : ""}`}
            aria-pressed={zoneMode === "custom"}
            onClick={() => {
              setZoneMode("custom");
              if (zones.length === 0) setZones([{ start: addAt, end: Math.min(duration, addAt + 5) }]);
            }}
          >
            Passages choisis
          </button>
        </div>

        {zoneMode === "custom" && (
          <>
            <p className="note">Glissez sur l&apos;onde pour ajouter un passage, ou réglez les temps ci-dessous (minutes:secondes).</p>
            {zones.length === 0 && <p className="note">Aucun passage pour l&apos;instant.</p>}
            <ol className="nz-zones">
              {zones.map((z, i) => (
                <li key={`${z.start}-${z.end}`} className="nz-zone-row">
                  <span className="nz-zone-num" aria-hidden="true">
                    {i + 1}
                  </span>
                  <TimeInput
                    value={z.start}
                    max={duration}
                    label={`Début du passage ${i + 1}`}
                    onChange={(v) => setZones((list) => addRange(list.filter((_, k) => k !== i), { start: Math.min(v, z.end - 0.1), end: z.end }))}
                  />
                  <span aria-hidden="true">→</span>
                  <TimeInput
                    value={z.end}
                    max={duration}
                    label={`Fin du passage ${i + 1}`}
                    onChange={(v) => setZones((list) => addRange(list.filter((_, k) => k !== i), { start: z.start, end: Math.max(v, z.start + 0.1) }))}
                  />
                  <button type="button" className="btn btn-quiet" onClick={() => playFrom(Math.max(0, z.start - 1))}>
                    Écouter
                  </button>
                  <button
                    type="button"
                    className="btn btn-quiet btn-danger"
                    onClick={() => setZones((list) => list.filter((_, k) => k !== i))}
                    aria-label={`Retirer le passage ${i + 1}`}
                  >
                    Retirer
                  </button>
                </li>
              ))}
            </ol>
            <button type="button" className="btn nz-add" onClick={() => setZones((list) => addRange(list, { start: addAt, end: Math.min(duration, addAt + 5) }))}>
              Ajouter un passage à {clock(addAt)}
            </button>
          </>
        )}

        <div className="nz-sample-box">
          <div>
            <strong>Échantillon de bruit</strong>
            <p className="note">
              {sample
                ? `Le bruit est appris sur le passage ${clock(sample.start)} → ${clock(sample.end)}.`
                : "Automatique : le bruit est estimé là où le son est le plus calme. Pour un meilleur résultat, montrez un passage où l'on n'entend que le bruit."}
            </p>
          </div>
          <div className="nz-actions">
            <button type="button" className={`btn ${tool === "sample" ? "btn-primary" : ""}`} aria-pressed={tool === "sample"} onClick={() => setTool(tool === "sample" ? "zone" : "sample")}>
              {tool === "sample" ? "Glissez sur l'onde…" : sample ? "Choisir un autre passage" : "Montrer le bruit seul"}
            </button>
            {sample && (
              <button type="button" className="btn btn-quiet" onClick={() => setSample(null)}>
                Revenir à l&apos;automatique
              </button>
            )}
          </div>
        </div>
      </section>

      <section className="panel" aria-labelledby="nz-how">
        <h2 id="nz-how" className="panel-sub">
          Réglages
        </h2>
        <div className="seg" role="group" aria-label="Préréglages">
          {PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              className={`seg-btn ${preset === p ? "is-on" : ""}`}
              aria-pressed={preset === p}
              onClick={() => set({ strength: p.strength, sensitivity: p.sensitivity })}
            >
              {p.label}
            </button>
          ))}
        </div>
        <label className="vol">
          <span className="label">
            Force · {Math.round(settings.strength * 100)} %{settings.strength > 0 ? ` (jusqu'à −${Math.round(settings.strength * 36)} dB)` : " (bruit de fond laissé)"}
          </span>
          <input className="seek" type="range" min={0} max={100} step={5} value={Math.round(settings.strength * 100)} onChange={(e) => set({ strength: Number(e.target.value) / 100 })} />
        </label>
        <label className="vol">
          <span className="label">Sensibilité · {Math.round(settings.sensitivity * 100)} %</span>
          <input className="seek" type="range" min={0} max={100} step={5} value={Math.round(settings.sensitivity * 100)} onChange={(e) => set({ sensitivity: Number(e.target.value) / 100 })} />
          <span className="note">Plus haut, les sons proches du bruit partent aussi : à monter doucement pour ne pas abîmer une voix.</span>
        </label>
        <div className="nz-row">
          <span className="label">Ronflement électrique</span>
          <div className="seg" role="group" aria-label="Ronflement électrique">
            {HUM.map((h) => (
              <button key={h.id} type="button" className={`seg-btn ${settings.hum === h.id ? "is-on" : ""}`} aria-pressed={settings.hum === h.id} onClick={() => set({ hum: h.id })}>
                {h.label}
              </button>
            ))}
          </div>
        </div>
        <div className="nz-row">
          <span className="label">Vent et grondement (graves sous 80 Hz)</span>
          <div className="seg" role="group" aria-label="Vent et grondement">
            <button type="button" className={`seg-btn ${!settings.rumble ? "is-on" : ""}`} aria-pressed={!settings.rumble} onClick={() => set({ rumble: false })}>
              Garder
            </button>
            <button type="button" className={`seg-btn ${settings.rumble ? "is-on" : ""}`} aria-pressed={settings.rumble} onClick={() => set({ rumble: true })}>
              Couper
            </button>
          </div>
        </div>

        {work?.cancellable ? (
          <div className="nz-work" role="status">
            <div className="progress-bar" data-busy={percent === null}>
              <i style={percent === null ? undefined : { width: `${percent}%` }} />
            </div>
            <div className="progress-text">
              <span>{work.label}…</span>
              <span>{percent === null ? "" : `${percent} %`}</span>
            </div>
            <button type="button" className="btn btn-quiet" onClick={cancelDenoise}>
              Annuler
            </button>
          </div>
        ) : (
          <button
            type="button"
            className="btn btn-primary btn-lg"
            disabled={busy || (clean !== null && !stale)}
            onClick={() => void process(media, effectiveZones, sample, settings, key)}
          >
            {clean === null ? "Nettoyer le son" : stale ? "Appliquer les réglages" : "Son nettoyé ✓"}
          </button>
        )}
        {result && !stale && (
          <p className="note" role="status">
            {settings.strength > 0 ? `Bruit de fond réduit (profil ${result.profile === "sample" ? "appris sur votre passage" : "estimé automatiquement"})` : "Bruit de fond laissé"}
            {result.hum ? ` · ronflement ${result.hum} Hz retiré` : settings.hum === "auto" ? " · pas de ronflement électrique détecté" : ""}
            {settings.rumble ? " · graves coupés sous 80 Hz" : ""}.
          </p>
        )}
      </section>

      <section className="panel" aria-labelledby="nz-save">
        <h2 id="nz-save" className="panel-sub">
          Télécharger
        </h2>
        {work && !work.cancellable && (
          <div className="nz-work" role="status">
            <div className="progress-bar" data-busy={percent === null}>
              <i style={percent === null ? undefined : { width: `${percent}%` }} />
            </div>
            <div className="progress-text">
              <span>{work.label}…</span>
              <span>{percent === null ? "" : `${percent} %`}</span>
            </div>
          </div>
        )}
        <div className="nz-actions">
          {media.hasVideo && (
            <button type="button" className="btn btn-primary" disabled={!clean || stale || busy} onClick={() => void save("video")}>
              Vidéo nettoyée
            </button>
          )}
          <button type="button" className={`btn ${media.hasVideo ? "" : "btn-primary"}`} disabled={!clean || stale || busy} onClick={() => void save("wav")}>
            {media.hasVideo ? "Son seul (WAV)" : "WAV, qualité d'origine"}
          </button>
          {canM4a && (
            <button type="button" className="btn" disabled={!clean || stale || busy} onClick={() => void save("m4a")}>
              {media.hasVideo ? "Son seul (M4A)" : "M4A, plus léger"}
            </button>
          )}
        </div>
        <p className="note">
          {stale
            ? "Appliquez d'abord vos derniers réglages."
            : media.hasVideo
              ? "L'image de la vidéo est gardée telle quelle, sans perte : seul le son change."
              : "Le WAV garde toute la qualité ; le M4A pèse environ dix fois moins."}
        </p>
      </section>

      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
