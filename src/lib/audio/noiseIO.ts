/**
 * Onglet Bruit : lecture d'un fichier son ou vidéo, nettoyage, et fichiers à télécharger.
 *
 * Lecture, du plus léger au plus lourd :
 * 1. Mediabunny lit le conteneur (MP4, MOV, WebM, MKV, MP3, WAV, OGG, FLAC, AAC, MPEG-TS) et décode le son
 *    avec le décodeur du navigateur, sans charger tout le fichier en mémoire ;
 * 2. sinon, le décodeur intégré du navigateur (decodeAudioData) ;
 * 3. sinon, FFmpeg (AVI, WMV, FLV, AMR, WMA…) : un module d'environ 35 Mo, téléchargé une seule fois avec
 *    l'accord de l'utilisateur, puis gardé par le service worker pour fonctionner hors ligne.
 *
 * Écriture : WAV toujours ; son compressé (M4A) et vidéo nettoyée là où le navigateur sait encoder.
 * La vidéo garde son image telle quelle (copiée sans réencodage) : seule la piste son est remplacée.
 * Rien ne quitte l'appareil.
 */
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import type { DenoiseRequest, DenoiseResponse } from "./denoise.worker";
import { denoise, type DenoiseResult, type DenoiseSettings, type TimeRange } from "./denoise";

export const MAX_MINUTES = 15;
/** Au-delà, le fichier entier ne tiendrait pas en mémoire pour FFmpeg ou le décodeur intégré. */
const MAX_BYTES_IN_MEMORY = 500 * 1024 * 1024;

export interface Media {
  file: File;
  /** Nom sans extension, pour nommer les fichiers téléchargés. */
  name: string;
  /** Extension d'origine, en minuscules, sans le point. */
  ext: string;
  hasVideo: boolean;
  /** Le son (un ou deux canaux) à sa fréquence d'origine ; sert aussi à la lecture. */
  buffer: AudioBuffer;
  /** Qui a lu le fichier : le navigateur, ou FFmpeg (le fichier reste alors chargé dans FFmpeg pour l'export). */
  reader: "browser" | "ffmpeg";
}

export type ProgressFn = (fraction: number | null, stage: string) => void;

/** Levée quand le navigateur ne sait pas lire le fichier : il faut FFmpeg. */
export class NeedsFfmpegError extends Error {
  constructor() {
    super("Format non lu par le navigateur.");
    this.name = "NeedsFfmpegError";
  }
}

const extOf = (file: File) => /\.([a-z0-9]{1,8})$/i.exec(file.name)?.[1].toLowerCase() ?? "";
const baseName = (file: File) => file.name.replace(/\.[^.]+$/, "").trim() || "son";

const tooLong = () => new Error(`Fichier trop long : ${MAX_MINUTES} minutes au maximum.`);

/** Tampon de lecture (un ou deux canaux) que l'on remplit soi-même. */
function makeBuffer(channels: number, length: number, sampleRate: number): AudioBuffer {
  return new AudioBuffer({ numberOfChannels: Math.min(2, Math.max(1, channels)), length: Math.max(1, length), sampleRate });
}

/**
 * Ajoute le canal `c` (sur `total`) aux canaux de sortie : mono et stéréo tels quels ; au-delà (5.1…),
 * mélange en stéréo — avant gauche et droite, centre des deux côtés, arrières de leur côté, grave laissé.
 */
function mixChannel(out: Float32Array[], c: number, total: number, src: Float32Array, at: number, count: number): void {
  const put = (dest: Float32Array, gain: number) => {
    const n = Math.min(count, dest.length - at);
    for (let i = Math.max(0, -at); i < n; i++) dest[at + i] += gain * src[i];
  };
  if (out.length === 1) return put(out[0], total === 1 ? 1 : 1 / total);
  if (total <= 2) return put(out[c], 1);
  if (c === 0 || c === 1) return put(out[c], 1);
  if (c === 2) {
    put(out[0], 0.707);
    put(out[1], 0.707);
  } else if (c !== 3) {
    put(out[c % 2], 0.707);
  }
}

/** 1. Lecture par Mediabunny. null : format inconnu ou son non décodable ici (on passe à la suite). */
async function readWithMediabunny(file: File, onProgress: ProgressFn): Promise<Media | null> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(file), formats: mb.ALL_FORMATS });
  try {
    if (!(await input.canRead())) return null;
    const videos = await input.getVideoTracks();
    const track = await input.getPrimaryAudioTrack();
    if (!track) {
      if (videos.length > 0) throw new Error("Cette vidéo n'a pas de son.");
      return null;
    }
    if (!(await track.canDecode())) return null;
    const sampleRate = await track.getSampleRate();
    const total = await track.getNumberOfChannels();
    const duration = (await input.getDurationFromMetadata()) ?? (await input.computeDuration());
    if (duration > MAX_MINUTES * 60 + 1) throw tooLong();

    onProgress(0, videos.length > 0 ? "Extraction du son de la vidéo" : "Lecture du son");
    const buffer = makeBuffer(total, Math.ceil(duration * sampleRate), sampleRate);
    const out = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
    let plane = new Float32Array(4096);
    const sink = new mb.AudioSampleSink(track);
    let lastReport = 0;
    for await (const sample of sink.samples()) {
      const frames = sample.numberOfFrames;
      if (plane.length < frames) plane = new Float32Array(frames);
      const at = Math.round(sample.timestamp * sampleRate);
      for (let c = 0; c < sample.numberOfChannels; c++) {
        sample.copyTo(plane, { planeIndex: c, format: "f32-planar" });
        mixChannel(out, c, sample.numberOfChannels, plane, at, frames);
      }
      sample.close();
      if (duration > 0 && sample.timestamp - lastReport > 1) {
        lastReport = sample.timestamp;
        onProgress(Math.min(1, sample.timestamp / duration), videos.length > 0 ? "Extraction du son de la vidéo" : "Lecture du son");
      }
    }
    return { file, name: baseName(file), ext: extOf(file), hasVideo: videos.length > 0, buffer, reader: "browser" };
  } catch (err) {
    // Les erreurs de lecture (fichier abîmé, codec refusé en cours de route) laissent sa chance au suivant ;
    // celles que l'on a levées soi-même (trop long, vidéo sans son) s'affichent.
    if (err instanceof Error && (err.message.startsWith("Fichier trop long") || err.message.includes("n'a pas de son"))) throw err;
    console.warn("[bruit] lecture par Mediabunny impossible :", err);
    return null;
  } finally {
    input.dispose();
  }
}

/** 2. Lecture par le décodeur intégré du navigateur. */
async function readWithBrowser(file: File): Promise<Media | null> {
  if (file.size > MAX_BYTES_IN_MEMORY) return null;
  let decoded: AudioBuffer;
  try {
    decoded = await new OfflineAudioContext(1, 1, 48000).decodeAudioData(await file.arrayBuffer());
  } catch {
    return null;
  }
  if (decoded.duration > MAX_MINUTES * 60 + 1) throw tooLong();
  let buffer = decoded;
  if (decoded.numberOfChannels > 2) {
    buffer = makeBuffer(2, decoded.length, decoded.sampleRate);
    const out = [buffer.getChannelData(0), buffer.getChannelData(1)];
    for (let c = 0; c < decoded.numberOfChannels; c++) mixChannel(out, c, decoded.numberOfChannels, decoded.getChannelData(c), 0, decoded.length);
  }
  const ext = extOf(file);
  const hasVideo = file.type.startsWith("video/") || ["mp4", "m4v", "mov", "webm", "mkv", "avi", "3gp", "ogv", "wmv", "flv", "mpg", "mpeg", "ts", "mts", "m2ts"].includes(ext);
  return { file, name: baseName(file), ext, hasVideo, buffer, reader: "browser" };
}

/**
 * Lit le son d'un fichier. Lève NeedsFfmpegError si seul FFmpeg peut le lire — sauf s'il est déjà installé
 * sur l'appareil, auquel cas il sert directement.
 */
export async function loadMedia(file: File, onProgress: ProgressFn): Promise<Media> {
  onProgress(null, "Ouverture du fichier");
  const media = (await readWithMediabunny(file, onProgress)) ?? (await readWithBrowser(file));
  if (media) return media;
  if (await ffmpegInstalled()) return readWithFfmpeg(file, onProgress);
  throw new NeedsFfmpegError();
}

// ——— FFmpeg ———

const FFMPEG_VERSION = "0.13.0";
const FFMPEG_BASE = `/ffmpeg/${FFMPEG_VERSION}/`;
const FFMPEG_WASM = `${FFMPEG_BASE}ffmpeg-core.wasm`;
/** Taille du module, pour la barre de progression quand le serveur ne la donne pas. */
const FFMPEG_BYTES = 34_716_119;
export const FFMPEG_MEGABYTES = Math.round(FFMPEG_BYTES / 1_000_000);

let ffmpeg: Promise<FFmpeg> | null = null;
/** Nom du fichier en cours dans le système de fichiers de FFmpeg (gardé pour l'export de la vidéo). */
let ffmpegInput: { file: File; name: string } | null = null;

/** Le module FFmpeg est-il déjà sur l'appareil (gardé par le service worker) ? */
export async function ffmpegInstalled(): Promise<boolean> {
  if (typeof caches === "undefined") return false;
  try {
    return (await caches.match(FFMPEG_WASM)) !== undefined;
  } catch {
    return false;
  }
}

/** Télécharge le module (avec progression) ; le service worker le garde au passage pour le hors-ligne. */
async function fetchWasm(onProgress: (fraction: number) => void): Promise<Blob> {
  const response = await fetch(FFMPEG_WASM);
  if (!response.ok || !response.body) throw new Error("Module FFmpeg indisponible.");
  const total = Number(response.headers.get("Content-Length")) || FFMPEG_BYTES;
  const reader = response.body.getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value as Uint8Array<ArrayBuffer>);
    received += value.length;
    onProgress(Math.min(1, received / total));
  }
  return new Blob(chunks, { type: "application/wasm" });
}

function getFfmpeg(onProgress: ProgressFn): Promise<FFmpeg> {
  if (!ffmpeg) {
    ffmpeg = (async () => {
      const { FFmpeg } = await import("@ffmpeg/ffmpeg");
      const offline = typeof navigator !== "undefined" && !navigator.onLine;
      if (offline && !(await ffmpegInstalled())) {
        throw new Error("Ce format demande le module FFmpeg : connectez-vous une fois à Internet pour le télécharger.");
      }
      onProgress(0, "Chargement du module FFmpeg");
      const wasm = await fetchWasm((fraction) => onProgress(fraction, "Chargement du module FFmpeg"));
      const wasmURL = URL.createObjectURL(wasm);
      try {
        const instance = new FFmpeg();
        await instance.load({ coreURL: new URL(`${FFMPEG_BASE}ffmpeg-core.js`, window.location.origin).href, wasmURL });
        return instance;
      } finally {
        URL.revokeObjectURL(wasmURL);
      }
    })();
    // Un échec (réseau coupé…) ne doit pas bloquer les essais suivants.
    ffmpeg.catch(() => {
      ffmpeg = null;
    });
  }
  return ffmpeg;
}

/** Durée annoncée par FFmpeg dans son journal (« Duration: 00:03:12.45 »), en secondes. */
function durationFromLog(lines: string[]): number | null {
  for (const line of lines) {
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(line);
    if (m) return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
  }
  return null;
}

/** Lit un WAV à échantillons flottants 32 bits (tel que l'écrit FFmpeg) dans un tampon de lecture. */
function readFloatWav(bytes: Uint8Array): AudioBuffer {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Son illisible.");
  let channels = 0;
  let sampleRate = 0;
  let bits = 0;
  for (let at = 12; at + 8 <= bytes.length; ) {
    const id = tag(at);
    let size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      channels = view.getUint16(body + 2, true);
      sampleRate = view.getUint32(body + 4, true);
      bits = view.getUint16(body + 14, true);
    } else if (id === "data") {
      if (bits !== 32 || channels < 1) throw new Error("Son illisible.");
      // Taille parfois laissée à zéro ou au maximum quand FFmpeg n'a pas pu revenir l'écrire.
      if (size === 0 || body + size > bytes.length) size = bytes.length - body;
      const frames = Math.floor(size / (4 * channels));
      const buffer = makeBuffer(channels, frames, sampleRate);
      const out = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < Math.min(channels, out.length); c++) out[c][i] = view.getFloat32(body + 4 * (i * channels + c), true);
      }
      return buffer;
    }
    at = body + size + (size % 2);
  }
  throw new Error("Son illisible.");
}

/** 3. Lecture par FFmpeg : le son est extrait en WAV flottant (mono ou stéréo), puis relu ici. */
export async function readWithFfmpeg(file: File, onProgress: ProgressFn): Promise<Media> {
  if (file.size > MAX_BYTES_IN_MEMORY) throw new Error("Fichier trop lourd pour ce format : 500 Mo au maximum.");
  const ff = await getFfmpeg(onProgress);
  if (ffmpegInput) {
    await ff.deleteFile(ffmpegInput.name).catch(() => {});
    ffmpegInput = null;
  }
  const ext = extOf(file);
  const name = `entree.${ext || "bin"}`;
  onProgress(null, "Lecture du fichier par FFmpeg");
  await ff.writeFile(name, new Uint8Array(await file.arrayBuffer()));
  ffmpegInput = { file, name };

  const log: string[] = [];
  const onLog = ({ message }: { message: string }) => log.push(message);
  const onProg = ({ progress }: { progress: number }) => onProgress(Math.max(0, Math.min(1, progress)), "Extraction du son");
  ff.on("log", onLog);
  ff.on("progress", onProg);
  try {
    const code = await ff.exec([
      "-i",
      name,
      "-vn",
      "-t",
      String(MAX_MINUTES * 60 + 1),
      "-af",
      "aformat=sample_fmts=flt:channel_layouts=mono|stereo:sample_rates=48000|44100|32000|24000|22050|16000|11025|8000",
      "-c:a",
      "pcm_f32le",
      "-f",
      "wav",
      "son.wav",
    ]);
    const duration = durationFromLog(log);
    if (duration !== null && duration > MAX_MINUTES * 60 + 1) throw tooLong();
    if (code !== 0) throw new Error("Aucun son lisible dans ce fichier, même avec FFmpeg.");
    const buffer = readFloatWav((await ff.readFile("son.wav")) as Uint8Array);
    await ff.deleteFile("son.wav").catch(() => {});
    const hasVideo = log.some((line) => /Stream #\d+:\d+.*Video:/.test(line) && !/attached pic/i.test(line));
    return { file, name: baseName(file), ext, hasVideo, buffer, reader: "ffmpeg" };
  } finally {
    ff.off("log", onLog);
    ff.off("progress", onProg);
  }
}

/**
 * Précharge le code (pas le module de 35 Mo) des lecteurs : une fois en cache, l'onglet Bruit
 * fonctionne hors ligne même s'il n'a jamais été ouvert.
 */
export function prewarmNoise(): void {
  void import("mediabunny").catch(() => {});
  getDenoiseWorker();
  void ffmpegInstalled().then((installed) => {
    if (installed) void import("@ffmpeg/ffmpeg").catch(() => {});
  });
}

// ——— Nettoyage ———

let worker: Worker | null = null;
let workerBroken = false;
let nextId = 1;
/** Rejette le nettoyage en cours : appelé quand on l'annule. */
let abortPending: ((error: Error) => void) | null = null;

/** Nettoyage arrêté à la demande de l'utilisateur. */
export class CancelledError extends Error {
  constructor() {
    super("Nettoyage annulé.");
    this.name = "CancelledError";
  }
}

function getDenoiseWorker(): Worker | null {
  if (workerBroken || typeof Worker === "undefined") return null;
  if (!worker) {
    try {
      worker = new Worker(new URL("./denoise.worker.ts", import.meta.url), { type: "module" });
      worker.addEventListener("error", () => {
        workerBroken = true;
        worker?.terminate();
        worker = null;
      });
    } catch {
      workerBroken = true;
      return null;
    }
  }
  return worker;
}

/** Arrête un nettoyage en cours (le travailleur est remplacé). */
export function cancelDenoise(): void {
  worker?.terminate();
  worker = null;
  abortPending?.(new CancelledError());
  abortPending = null;
}

/**
 * Nettoie le son de `buffer` dans les passages `zones` et rend un nouveau tampon (l'original est intact).
 * Le calcul se fait dans un travailleur ; à défaut, dans la page.
 */
export async function runDenoise(
  buffer: AudioBuffer,
  zones: TimeRange[],
  noiseSample: TimeRange | null,
  settings: DenoiseSettings,
  onProgress: (fraction: number) => void,
): Promise<{ buffer: AudioBuffer; result: DenoiseResult }> {
  const copies = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c).slice());
  const w = getDenoiseWorker();
  let cleaned: Float32Array[];
  let result: DenoiseResult;
  if (!w) {
    result = denoise(copies, buffer.sampleRate, zones, noiseSample, settings, onProgress);
    cleaned = copies;
  } else {
    ({ channels: cleaned, result } = await new Promise<{ channels: Float32Array[]; result: DenoiseResult }>((resolve, reject) => {
      const id = nextId++;
      const done = () => {
        w.removeEventListener("message", onMessage);
        w.removeEventListener("error", onError);
        abortPending = null;
      };
      const onMessage = (event: MessageEvent<DenoiseResponse>) => {
        const message = event.data;
        if (message.id !== id) return;
        if (message.type === "progress") {
          onProgress(message.fraction);
          return;
        }
        done();
        if (message.type === "error") reject(new Error(message.message));
        else resolve({ channels: message.channels, result: message.result });
      };
      const onError = () => {
        done();
        reject(new Error("Le calcul s'est arrêté."));
      };
      abortPending = (error) => {
        done();
        reject(error);
      };
      w.addEventListener("message", onMessage);
      w.addEventListener("error", onError);
      const request: DenoiseRequest = { id, channels: copies, sampleRate: buffer.sampleRate, zones, noiseSample, settings };
      w.postMessage(request, copies.map((ch) => ch.buffer as ArrayBuffer));
    }));
  }
  const out = makeBuffer(cleaned.length, cleaned[0].length, buffer.sampleRate);
  cleaned.forEach((ch, c) => out.copyToChannel(ch as Float32Array<ArrayBuffer>, c));
  return { buffer: out, result };
}

// ——— Fichiers à télécharger ———

export interface Download {
  blob: Blob;
  fileName: string;
}

/** WAV 16 bits, canaux entrelacés. */
export function encodeWavChannels(buffer: AudioBuffer): ArrayBuffer {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const count = channels.length;
  const frames = buffer.length;
  const bytes = frames * count * 2;
  const out = new ArrayBuffer(44 + bytes);
  const view = new DataView(out);
  const text = (at: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i));
  };
  text(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, count, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * count * 2, true);
  view.setUint16(32, count * 2, true);
  view.setUint16(34, 16, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  const samples = new Int16Array(out, 44, frames * count);
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < count; c++) {
      const v = Math.max(-1, Math.min(1, channels[c][i]));
      samples[i * count + c] = v < 0 ? v * 0x8000 : v * 0x7fff;
    }
  }
  return out;
}

const outName = (media: Media, ext: string) => `${media.name}-sans-bruit.${ext}`;

export function wavDownload(media: Media, cleaned: AudioBuffer): Download {
  return { blob: new Blob([encodeWavChannels(cleaned)], { type: "audio/wav" }), fileName: outName(media, "wav") };
}

type Mediabunny = typeof import("mediabunny");

/** Envoie le son à l'encodeur, une seconde à la fois. */
async function feedAudio(mb: Mediabunny, source: InstanceType<Mediabunny["AudioSampleSource"]>, buffer: AudioBuffer, onProgress?: (fraction: number) => void): Promise<void> {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) => buffer.getChannelData(c));
  const step = buffer.sampleRate;
  for (let at = 0; at < buffer.length; at += step) {
    const frames = Math.min(step, buffer.length - at);
    const data = new Float32Array(frames * channels.length);
    channels.forEach((ch, c) => data.set(ch.subarray(at, at + frames), c * frames));
    const sample = new mb.AudioSample({ data, format: "f32-planar", numberOfChannels: channels.length, sampleRate: buffer.sampleRate, timestamp: at / buffer.sampleRate });
    await source.add(sample);
    sample.close();
    onProgress?.(at / buffer.length);
  }
  source.close();
}

/** Le son compressé que ce navigateur sait écrire (AAC dans un M4A), ou null. */
export async function compressedAudioSupported(buffer: AudioBuffer): Promise<boolean> {
  try {
    const mb = await import("mediabunny");
    return await mb.canEncodeAudio("aac", { numberOfChannels: buffer.numberOfChannels, sampleRate: buffer.sampleRate });
  } catch {
    return false;
  }
}

/** Son nettoyé en M4A (AAC), plus léger que le WAV. */
export async function m4aDownload(media: Media, cleaned: AudioBuffer, onProgress: (fraction: number) => void): Promise<Download> {
  const mb = await import("mediabunny");
  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: "in-memory" }), target: new mb.BufferTarget() });
  const source = new mb.AudioSampleSource({ codec: "aac", quality: mb.QUALITY_HIGH });
  output.addAudioTrack(source);
  await output.start();
  await feedAudio(mb, source, cleaned, onProgress);
  await output.finalize();
  const data = output.target.buffer;
  if (!data) throw new Error("L'encodage a échoué.");
  return { blob: new Blob([data], { type: "audio/mp4" }), fileName: outName(media, "m4a") };
}

/** Vidéo d'origine, image intacte, avec le son nettoyé. */
export async function videoDownload(media: Media, cleaned: AudioBuffer, onProgress: (fraction: number) => void): Promise<Download> {
  return media.reader === "ffmpeg" ? videoWithFfmpeg(media, cleaned, onProgress) : videoWithMediabunny(media, cleaned, onProgress);
}

async function videoWithMediabunny(media: Media, cleaned: AudioBuffer, onProgress: (fraction: number) => void): Promise<Download> {
  const mb = await import("mediabunny");
  const input = new mb.Input({ source: new mb.BlobSource(media.file), formats: mb.ALL_FORMATS });
  try {
    const inFormat = await input.getFormat();
    // Même conteneur qu'à l'origine, pour que la vidéo se relise partout où elle se lisait.
    const format =
      inFormat instanceof mb.QuickTimeInputFormat
        ? new mb.MovOutputFormat({ fastStart: "in-memory" })
        : inFormat instanceof mb.WebMInputFormat
          ? new mb.WebMOutputFormat()
          : inFormat instanceof mb.MatroskaInputFormat
            ? new mb.MkvOutputFormat()
            : inFormat instanceof mb.MpegTsInputFormat
              ? new mb.MpegTsOutputFormat()
              : new mb.Mp4OutputFormat({ fastStart: "in-memory" });
    const supported = format.getSupportedAudioCodecs();
    const wanted = (format instanceof mb.WebMOutputFormat ? ["opus", "vorbis"] : ["aac", "opus", "mp3", "flac"]).filter((codec) => supported.includes(codec as never));
    const codec = await mb.getFirstEncodableAudioCodec(wanted as Parameters<Mediabunny["getFirstEncodableAudioCodec"]>[0], {
      numberOfChannels: cleaned.numberOfChannels,
      sampleRate: cleaned.sampleRate,
    });
    if (!codec) throw new Error("Ce navigateur ne sait pas réencoder le son de cette vidéo. Téléchargez le son seul (WAV), ou essayez avec Chrome ou Edge.");

    const output = new mb.Output({ format, target: new mb.BufferTarget() });
    // La conversion recopie l'image de la vidéo d'origine (sans la réencoder) ; le son d'origine est laissé.
    const conversion = await mb.Conversion.init({ input, output, tracks: "primary", audio: { discard: true }, composable: true, showWarnings: false });
    const source = new mb.AudioSampleSource({ codec, quality: mb.QUALITY_HIGH });
    output.addAudioTrack(source);
    conversion.onProgress = (fraction) => onProgress(fraction);
    await output.start();
    await Promise.all([conversion.execute(), feedAudio(mb, source, cleaned)]);
    await output.finalize();
    const data = output.target.buffer;
    if (!data) throw new Error("L'écriture de la vidéo a échoué.");
    return { blob: new Blob([data], { type: format.mimeType }), fileName: outName(media, format.fileExtension.replace(/^\./, "")) };
  } finally {
    input.dispose();
  }
}

async function videoWithFfmpeg(media: Media, cleaned: AudioBuffer, onProgress: (fraction: number) => void): Promise<Download> {
  const ff = await getFfmpeg(() => {});
  if (!ffmpegInput || ffmpegInput.file !== media.file) {
    // Le fichier n'est plus chargé dans FFmpeg (autre fichier ouvert entre-temps) : on le recharge.
    if (ffmpegInput) await ff.deleteFile(ffmpegInput.name).catch(() => {});
    const name = `entree.${media.ext || "bin"}`;
    await ff.writeFile(name, new Uint8Array(await media.file.arrayBuffer()));
    ffmpegInput = { file: media.file, name };
  }
  await ff.writeFile("propre.wav", new Uint8Array(encodeWavChannels(cleaned)));
  const onProg = ({ progress }: { progress: number }) => onProgress(Math.max(0, Math.min(1, progress)));
  ff.on("progress", onProg);
  try {
    // L'image est recopiée telle quelle ; le son prend l'encodeur habituel du conteneur d'origine.
    let ext = media.ext || "mkv";
    let code = await ff.exec(["-i", ffmpegInput.name, "-i", "propre.wav", "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", `sortie.${ext}`]);
    if (code !== 0) {
      // Conteneur qui refuse ce mélange : le MKV accepte presque toute image, avec un son AAC.
      await ff.deleteFile(`sortie.${ext}`).catch(() => {});
      ext = "mkv";
      code = await ff.exec(["-i", ffmpegInput.name, "-i", "propre.wav", "-map", "0:v:0", "-map", "1:a:0", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "sortie.mkv"]);
    }
    if (code !== 0) throw new Error("L'écriture de la vidéo a échoué. Téléchargez le son seul (WAV).");
    const data = (await ff.readFile(`sortie.${ext}`)) as Uint8Array<ArrayBuffer>;
    await ff.deleteFile(`sortie.${ext}`).catch(() => {});
    return { blob: new Blob([data], { type: ext === "mkv" ? "video/x-matroska" : `video/${ext}` }), fileName: outName(media, ext) };
  } finally {
    ff.off("progress", onProg);
    await ff.deleteFile("propre.wav").catch(() => {});
  }
}

/** Libère le fichier gardé dans FFmpeg (fichier fermé). */
export function forgetMedia(): void {
  const input = ffmpegInput;
  ffmpegInput = null;
  if (input && ffmpeg) void ffmpeg.then((ff) => ff.deleteFile(input.name)).catch(() => {});
}

/** Enveloppe du son pour le dessin : le maximum absolu (tous canaux) sur `count` tranches égales. */
export function peaks(buffer: AudioBuffer, count: number): Float32Array {
  const out = new Float32Array(count);
  const per = buffer.length / count;
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const ch = buffer.getChannelData(c);
    for (let k = 0; k < count; k++) {
      const from = Math.floor(k * per);
      const to = Math.min(ch.length, Math.floor((k + 1) * per));
      let max = out[k];
      // Au-delà de quelques milliers d'échantillons par tranche, on en lit un sur quatre : l'œil n'y voit rien.
      const step = to - from > 4096 ? 4 : 1;
      for (let i = from; i < to; i += step) {
        const v = ch[i] < 0 ? -ch[i] : ch[i];
        if (v > max) max = v;
      }
      out[k] = max;
    }
  }
  return out;
}
