/**
 * Réduction du bruit de fond d'un enregistrement, entièrement sur l'appareil.
 *
 * Trois traitements, appliqués seulement dans les passages choisis (fondus aux bords) :
 * - le ronflement du secteur (50 ou 60 Hz et ses harmoniques), retiré par des filtres coupe-bande étroits ;
 * - le grondement grave (vent, manipulation du micro), retiré par un passe-haut à 80 Hz ;
 * - le bruit de fond continu (souffle, ventilateur, rumeur), retiré par « porte spectrale » :
 *   on apprend le niveau du bruit dans chaque bande de fréquence (sur un passage de bruit seul, ou
 *   automatiquement), puis, trame par trame, on atténue les bandes qui ne dépassent pas ce niveau.
 *   Le masque est lissé dans le temps et en fréquence pour éviter les « gazouillis ».
 *
 * Le calcul se fait en place, au fil du signal : il ne garde en mémoire que quelques trames.
 */
import { FFT, hannWindow } from "./fft";

/** Un passage, en secondes. */
export interface TimeRange {
  start: number;
  end: number;
}

export type HumMode = "off" | "auto" | "50" | "60";

export interface DenoiseSettings {
  /** Force de la réduction du bruit de fond : 0 (aucune) à 1 (jusqu'à −36 dB). */
  strength: number;
  /** 0 : n'atténue que ce qui ressemble nettement au bruit ; 1 : atténue plus largement. */
  sensitivity: number;
  /** Ronflement du secteur : détecté seul, forcé à 50 ou 60 Hz, ou laissé. */
  hum: HumMode;
  /** Coupe les graves sous 80 Hz (vent, grondement, chocs sur le micro). */
  rumble: boolean;
}

export const DEFAULT_DENOISE: DenoiseSettings = { strength: 0.7, sensitivity: 0.5, hum: "auto", rumble: false };

export interface DenoiseResult {
  /** Fréquence du ronflement retiré, ou null. */
  hum: 50 | 60 | null;
  /** D'où vient le profil du bruit : le passage choisi, ou une estimation automatique. */
  profile: "sample" | "auto";
}

/** Durée des fondus aux bords d'un passage traité. */
const FADE_S = 0.04;
/** Signal lu en plus de chaque côté d'un passage, le temps que les filtres se mettent en route. */
const PAD_S = 0.5;
const MAX_REDUCTION_DB = 36;
/**
 * Masque = r³ / (1 + r³), r étant le rapport de la puissance au seuil : la transition entre « bruit » et
 * « son utile » s'étale sur ±1,45 dB autour du seuil. L'exposant entier évite une puissance par bande.
 */
/**
 * La puissance est lissée avant d'être comparée au seuil : sur LOOK trames de part et d'autre (dans le
 * temps) et une bande de part et d'autre (en fréquence). Le bruit, dont la puissance fluctue beaucoup d'une
 * trame à l'autre, reste ainsi sous le seuil au lieu d'y passer par instants (les « gazouillis »).
 */
const LOOK = 4;
/** Marge du seuil au-dessus du bruit moyen, en dB : 9 dB (sensibilité 0) à 3 dB (sensibilité 1). */
const MARGIN_MAX_DB = 9;
const MARGIN_MIN_DB = 3;
/** Trames examinées pour l'estimation automatique du bruit. */
const AUTO_FRAMES = 1200;
/** Puissance d'un bruit dans une bande : son 20e centile vaut environ 0,22 fois sa moyenne (loi exponentielle). */
const P20_OF_MEAN = 0.223;

/** Taille des trames d'analyse : ~43 ms quelle que soit la fréquence d'échantillonnage. */
export function frameSize(sampleRate: number): number {
  return sampleRate >= 32000 ? 2048 : sampleRate >= 16000 ? 1024 : 512;
}

// ——— Filtres ———

/** Filtre du second ordre (formules de R. Bristow-Johnson), forme directe transposée. */
export class Biquad {
  private z1 = 0;
  private z2 = 0;
  private readonly b0: number;
  private readonly b1: number;
  private readonly b2: number;
  private readonly a1: number;
  private readonly a2: number;

  private constructor(b0: number, b1: number, b2: number, a0: number, a1: number, a2: number) {
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  /** Coupe-bande centré sur `freq`, large de `bandwidth` Hz. */
  static notch(freq: number, bandwidth: number, sampleRate: number): Biquad {
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * (freq / bandwidth));
    return new Biquad(1, -2 * cos, 1, 1 + alpha, -2 * cos, 1 - alpha);
  }

  /** Passe-haut à `freq` Hz, de facteur de qualité `q`. */
  static highpass(freq: number, q: number, sampleRate: number): Biquad {
    const w0 = (2 * Math.PI * freq) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * q);
    return new Biquad((1 + cos) / 2, -(1 + cos), (1 + cos) / 2, 1 + alpha, -2 * cos, 1 - alpha);
  }

  process(x: number): number {
    const y = this.b0 * x + this.z1;
    this.z1 = this.b1 * x - this.a1 * y + this.z2;
    this.z2 = this.b2 * x - this.a2 * y;
    return y;
  }
}

/** Les filtres d'un canal : passe-haut (deux étages, pente de 24 dB par octave) puis coupe-bandes. */
function filterChain(rumble: boolean, hum: 50 | 60 | null, sampleRate: number): Biquad[] {
  const chain: Biquad[] = [];
  if (rumble) {
    // Butterworth du 4e ordre : deux étages aux facteurs de qualité 0,541 et 1,307.
    chain.push(Biquad.highpass(80, 0.5412, sampleRate), Biquad.highpass(80, 1.3066, sampleRate));
  }
  if (hum) {
    for (let h = 1; h <= 8 && h * hum < sampleRate * 0.45; h++) chain.push(Biquad.notch(h * hum, 4, sampleRate));
  }
  return chain;
}

const runChain = (chain: Biquad[], x: number) => {
  for (const filter of chain) x = filter.process(x);
  return x;
};

// ——— Ronflement du secteur ———

/** Puissance de `x` à la fréquence `freq` sur `n` échantillons fenêtrés (algorithme de Goertzel). */
function goertzel(x: Float32Array, n: number, freq: number, sampleRate: number): number {
  const k = 2 * Math.cos((2 * Math.PI * freq) / sampleRate);
  let s1 = 0;
  let s2 = 0;
  for (let i = 0; i < n; i++) {
    const s0 = x[i] + k * s1 - s2;
    s2 = s1;
    s1 = s0;
  }
  return s1 * s1 + s2 * s2 - k * s1 * s2;
}

/**
 * Cherche un ronflement à 50 ou 60 Hz dans les passages donnés (en échantillons) : des raies nettes à la
 * fondamentale et aux trois harmoniques suivantes, bien au-dessus des fréquences voisines.
 */
export function detectHum(channels: Float32Array[], sampleRate: number, ranges: [number, number][]): 50 | 60 | null {
  const total = ranges.reduce((sum, [s, e]) => sum + (e - s), 0);
  const n = Math.min(sampleRate, total);
  if (n < sampleRate / 4) return null;
  const windows = Math.max(1, Math.min(12, Math.floor(total / n)));
  const win = hannWindow(n);
  const buf = new Float32Array(n);
  const scores: Record<50 | 60, number[]> = { 50: [], 60: [] };

  for (let w = 0; w < windows; w++) {
    // Position de la fenêtre dans les passages mis bout à bout, puis dans le signal.
    let offset = Math.floor(((total - n) * (w + 0.5)) / windows);
    let start = -1;
    for (const [s, e] of ranges) {
      if (offset + n <= e - s) {
        start = s + offset;
        break;
      }
      offset = Math.max(0, offset - (e - s));
    }
    if (start < 0) continue;
    let energy = 0;
    for (let i = 0; i < n; i++) {
      let v = 0;
      for (const ch of channels) v += ch[start + i];
      buf[i] = (v / channels.length) * win[i];
      energy += buf[i] * buf[i];
    }
    if (energy < 1e-10) continue;
    for (const base of [50, 60] as const) {
      let sum = 0;
      for (let h = 1; h <= 4; h++) {
        const f = h * base;
        const peak = goertzel(buf, n, f, sampleRate);
        const around = (goertzel(buf, n, f - 5, sampleRate) + goertzel(buf, n, f + 5, sampleRate)) / 2;
        sum += 10 * Math.log10((peak + 1e-20) / (around + 1e-20));
      }
      scores[base].push(sum / 4);
    }
  }
  const median = (values: number[]) => {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  };
  const s50 = median(scores[50]);
  const s60 = median(scores[60]);
  const best = s50 >= s60 ? 50 : 60;
  const top = Math.max(s50, s60);
  return top >= 10 && Math.abs(s50 - s60) >= 3 ? best : null;
}

// ——— Spectres ———

interface Stft {
  n: number;
  hop: number;
  bins: number;
  fft: FFT;
  win: Float32Array;
  re: Float32Array;
  im: Float32Array;
}

function makeStft(sampleRate: number): Stft {
  const n = frameSize(sampleRate);
  return { n, hop: n / 4, bins: n / 2 + 1, fft: new FFT(n), win: hannWindow(n), re: new Float32Array(n), im: new Float32Array(n) };
}

/**
 * Puissance par bande des spectres déjà calculés dans `re`/`im`. Deux canaux sont transformés ensemble
 * (gauche en partie réelle, droite en partie imaginaire) : on sépare leurs spectres avant d'en faire la moyenne.
 */
function bandPower(re: Float32Array, im: Float32Array, stereo: boolean, n: number, bins: number, out: Float32Array): void {
  for (let k = 0; k < bins; k++) {
    if (!stereo) {
      out[k] = re[k] * re[k] + im[k] * im[k];
      continue;
    }
    const nk = (n - k) & (n - 1);
    const lr = (re[k] + re[nk]) / 2;
    const li = (im[k] - im[nk]) / 2;
    const rr = (im[k] + im[nk]) / 2;
    const ri = (re[nk] - re[k]) / 2;
    out[k] = (lr * lr + li * li + rr * rr + ri * ri) / 2;
  }
}

/** Puissance par bande de la trame qui commence à `start`, sans filtrage. */
function framePower(channels: Float32Array[], start: number, st: Stft, out: Float32Array): void {
  const { n, win, re, im, fft, bins } = st;
  const len = channels[0].length;
  const stereo = channels.length > 1;
  for (let i = 0; i < n; i++) {
    const x = start + i;
    const inside = x >= 0 && x < len;
    re[i] = inside ? channels[0][x] * win[i] : 0;
    im[i] = inside && stereo ? channels[1][x] * win[i] : 0;
  }
  fft.transform(re, im);
  bandPower(re, im, stereo, n, bins, out);
}

/**
 * Seuil de puissance par bande au-dessus duquel un son est gardé : puissance moyenne du bruit, plus une marge.
 * Profil tiré du passage de bruit seul s'il est donné, sinon estimé sur les passages à traiter.
 */
function noiseThreshold(
  channels: Float32Array[],
  st: Stft,
  sample: [number, number] | null,
  ranges: [number, number][],
  sensitivity: number,
): { threshold: Float32Array; profile: "sample" | "auto" } {
  const { n, hop, bins } = st;
  const s = Math.min(1, Math.max(0, sensitivity));
  const margin = Math.pow(10, (MARGIN_MAX_DB - (MARGIN_MAX_DB - MARGIN_MIN_DB) * s) / 10);
  const power = new Float32Array(bins);
  const threshold = new Float32Array(bins);

  if (sample && sample[1] - sample[0] >= n / 2) {
    // Puissance moyenne par bande, sur les trames du passage.
    const mean = new Float64Array(bins);
    let count = 0;
    for (let pos = sample[0]; pos === sample[0] || pos + n <= sample[1]; pos += hop) {
      framePower(channels, pos, st, power);
      count++;
      for (let k = 0; k < bins; k++) mean[k] += power[k];
    }
    for (let k = 0; k < bins; k++) threshold[k] = (mean[k] / count) * margin;
    return { threshold, profile: "sample" };
  }

  // Estimation automatique : dans chaque bande, le bruit de fond est ce qui reste quand le son utile se tait,
  // soit les valeurs les plus basses. On prend le 20e centile, ramené à la moyenne d'un bruit.
  const total = ranges.reduce((sum, [a, b]) => sum + (b - a), 0);
  const frames = Math.max(1, Math.min(AUTO_FRAMES, Math.floor(total / hop)));
  const all = new Float32Array(frames * bins);
  for (let f = 0; f < frames; f++) {
    let offset = Math.floor((Math.max(0, total - n) * (f + 0.5)) / frames);
    let start = ranges[0][0];
    for (const [a, b] of ranges) {
      if (offset < b - a) {
        start = a + offset;
        break;
      }
      offset -= b - a;
    }
    framePower(channels, start, st, power);
    all.set(power, f * bins);
  }
  const column = new Float32Array(frames);
  const rank = Math.floor(frames * 0.2);
  for (let k = 0; k < bins; k++) {
    for (let f = 0; f < frames; f++) column[f] = all[f * bins + k];
    column.sort();
    threshold[k] = (column[rank] / P20_OF_MEAN) * margin;
  }
  return { threshold, profile: "auto" };
}

// ——— Passages ———

/** Poids du traitement en chaque échantillon : 1 dans les passages, 0 ailleurs, fondu en cosinus aux bords. */
function zoneWeight(zones: [number, number][], fade: number, length: number): (x: number) => number {
  const half = fade / 2;
  const ramp = (p: number) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, p)));
  return (x) => {
    let w = 0;
    for (const [s, e] of zones) {
      // Un passage qui touche le début ou la fin du fichier n'a pas de fondu de ce côté.
      const left = s <= 0 ? -Infinity : s - half;
      const right = e >= length ? Infinity : e + half;
      if (x < left || x >= right) continue;
      let v = 1;
      if (x < s + half && s > 0) v = Math.min(v, ramp((x - left) / fade));
      if (x > e - half && e < length) v = Math.min(v, ramp((right - x) / fade));
      if (v > w) w = v;
      if (w >= 1) break;
    }
    return w;
  };
}

/** Passages triés, bornés au signal, les chevauchements fusionnés (en échantillons). */
export function mergeRanges(ranges: TimeRange[], sampleRate: number, length: number): [number, number][] {
  const list = ranges
    .map((r): [number, number] => [Math.max(0, Math.round(Math.min(r.start, r.end) * sampleRate)), Math.min(length, Math.round(Math.max(r.start, r.end) * sampleRate))])
    .filter(([s, e]) => e > s)
    .sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const [s, e] of list) {
    const last = merged[merged.length - 1];
    if (last && s <= last[1]) last[1] = Math.max(last[1], e);
    else merged.push([s, e]);
  }
  return merged;
}

// ——— Traitement ———

interface Segment {
  start: number;
  end: number;
  zones: [number, number][];
}

/**
 * Nettoie `channels` (un ou deux canaux) en place dans les passages `zones`.
 * `noiseSample` : un passage où l'on n'entend que le bruit, pour en apprendre le profil.
 */
export function denoise(
  channels: Float32Array[],
  sampleRate: number,
  zones: TimeRange[],
  noiseSample: TimeRange | null,
  settings: DenoiseSettings,
  onProgress?: (fraction: number) => void,
): DenoiseResult {
  if (channels.length === 0 || channels.length > 2) throw new Error("Un ou deux canaux attendus.");
  const length = channels[0].length;
  const ranges = mergeRanges(zones, sampleRate, length);
  if (ranges.length === 0) return { hum: null, profile: "auto" };

  const hum = settings.hum === "auto" ? detectHum(channels, sampleRate, ranges) : settings.hum === "off" ? null : settings.hum === "50" ? 50 : 60;
  const st = makeStft(sampleRate);
  const sample = noiseSample ? (mergeRanges([noiseSample], sampleRate, length)[0] ?? null) : null;
  const strength = Math.min(1, Math.max(0, settings.strength));
  const floor = Math.pow(10, (-strength * MAX_REDUCTION_DB) / 20);
  const { threshold, profile } = strength > 0 ? noiseThreshold(channels, st, sample, ranges, settings.sensitivity) : { threshold: null, profile: "auto" as const };

  // Chaque passage est lu avec une marge de part et d'autre ; des marges qui se touchent ne font qu'un segment.
  const fade = Math.round(FADE_S * sampleRate);
  const pad = Math.round(PAD_S * sampleRate) + fade;
  const segments: Segment[] = [];
  for (const zone of ranges) {
    const start = Math.max(0, zone[0] - pad);
    const end = Math.min(length, zone[1] + pad);
    const last = segments[segments.length - 1];
    if (last && start <= last.end) {
      last.end = Math.max(last.end, end);
      last.zones.push(zone);
    } else {
      segments.push({ start, end, zones: [zone] });
    }
  }

  const work = segments.reduce((sum, s) => sum + (s.end - s.start), 0);
  let done = 0;
  const progress = (samples: number) => {
    done += samples;
    onProgress?.(Math.min(1, done / work));
  };

  for (const segment of segments) {
    const chains = channels.map(() => filterChain(settings.rumble, hum, sampleRate));
    const weight = zoneWeight(segment.zones, fade, length);
    if (threshold) processSpectral(channels, segment, weight, chains, st, threshold, floor, progress);
    else processFilters(channels, segment, weight, chains, progress);
  }
  onProgress?.(1);
  return { hum, profile: strength > 0 ? profile : "auto" };
}

/** Sans réduction du bruit de fond : seulement les filtres, échantillon par échantillon. */
function processFilters(channels: Float32Array[], segment: Segment, weight: (x: number) => number, chains: Biquad[][], progress: (samples: number) => void): void {
  if (chains[0].length === 0) {
    progress(segment.end - segment.start);
    return;
  }
  const step = 65536;
  for (let x = segment.start; x < segment.end; x++) {
    const w = weight(x);
    for (let c = 0; c < channels.length; c++) {
      const ch = channels[c];
      const y = runChain(chains[c], ch[x]);
      if (w > 0) ch[x] += w * (y - ch[x]);
    }
    if ((x - segment.start) % step === step - 1) progress(step);
  }
  progress((segment.end - segment.start) % step);
}

/**
 * Porte spectrale au fil du signal. Trame t : échantillons [début − n + hop + t·hop, … + n).
 * Une trame n'est finalisée que quand ses LOOK suivantes sont connues (lissage dans le temps) ; elle est
 * alors resynthétisée et ajoutée aux précédentes. Chaque tranche de `hop` échantillons terminée est
 * écrite à sa place, bien derrière la lecture : le calcul peut se faire en place.
 */
function processSpectral(
  channels: Float32Array[],
  segment: Segment,
  weight: (x: number) => number,
  chains: Biquad[][],
  st: Stft,
  threshold: Float32Array,
  floor: number,
  progress: (samples: number) => void,
): void {
  const { n, hop, bins, fft, win } = st;
  const stereo = channels.length > 1;
  const length = channels[0].length;
  const { start: a, end: b } = segment;
  const ringSize = 2 * LOOK + 1;
  const ringRe = Array.from({ length: ringSize }, () => new Float32Array(n));
  const ringIm = Array.from({ length: ringSize }, () => new Float32Array(n));
  const ringPower = Array.from({ length: ringSize }, () => new Float32Array(bins));
  const frames = channels.map(() => new Float32Array(n));
  const acc = channels.map(() => new Float32Array(n));
  const power = new Float32Array(bins);
  const gain = new Float32Array(bins);
  // Somme des carrés des fenêtres qui se recouvrent : la resynthèse est divisée par elle.
  let norm = 0;
  for (let i = 0; i < n; i += hop) norm += win[i] * win[i];
  const total = Math.ceil((b - a + n - hop) / hop);

  const finalize = (u: number, last: number) => {
    // Puissance lissée dans le temps (pondération triangulaire), comparée au seuil du bruit :
    // le masque vaut presque 1 nettement au-dessus du seuil, presque 0 en dessous.
    gain.fill(0);
    let sum = 0;
    for (let j = -LOOK; j <= LOOK; j++) {
      const v = u + j;
      if (v < 0 || v > last) continue;
      const wt = LOOK + 1 - Math.abs(j);
      sum += wt;
      const p = ringPower[v % ringSize];
      for (let k = 0; k < bins; k++) gain[k] += wt * p[k];
    }
    for (let k = 0; k < bins; k++) {
      const r = gain[k] / sum / threshold[k];
      const r3 = r * r * r;
      gain[k] = floor + ((1 - floor) * r3) / (1 + r3);
    }

    const re = ringRe[u % ringSize];
    const im = ringIm[u % ringSize];
    re[0] *= gain[0];
    im[0] *= gain[0];
    for (let k = 1; k < n / 2; k++) {
      const g = gain[k];
      re[k] *= g;
      im[k] *= g;
      re[n - k] *= g;
      im[n - k] *= g;
    }
    re[n / 2] *= gain[n / 2];
    im[n / 2] *= gain[n / 2];
    fft.transform(re, im, true);

    const fu = a - n + hop + u * hop;
    for (let c = 0; c < channels.length; c++) {
      const out = c === 0 ? re : im;
      const sumBuf = acc[c];
      for (let i = 0; i < n; i++) sumBuf[i] += out[i] * win[i];
    }
    for (let j = 0; j < hop; j++) {
      const x = fu + j;
      if (x < a || x >= b || x >= length) continue;
      const w = weight(x);
      if (w <= 0) continue;
      for (let c = 0; c < channels.length; c++) {
        const ch = channels[c];
        ch[x] += w * (acc[c][j] / norm - ch[x]);
      }
    }
    for (const sumBuf of acc) {
      sumBuf.copyWithin(0, hop);
      sumBuf.fill(0, n - hop);
    }
  };

  for (let t = 0; t < total; t++) {
    const base = a + t * hop;
    for (let c = 0; c < channels.length; c++) {
      const frame = frames[c];
      const ch = channels[c];
      const chain = chains[c];
      frame.copyWithin(0, hop);
      for (let j = 0; j < hop; j++) {
        const x = base + j;
        frame[n - hop + j] = runChain(chain, x < length ? ch[x] : 0);
      }
    }
    const slot = t % ringSize;
    const re = ringRe[slot];
    const im = ringIm[slot];
    for (let i = 0; i < n; i++) {
      re[i] = frames[0][i] * win[i];
      im[i] = stereo ? frames[1][i] * win[i] : 0;
    }
    fft.transform(re, im);
    bandPower(re, im, stereo, n, bins, power);
    // Lissage en fréquence (1-2-1) ; la puissance de la trame attend là son lissage dans le temps.
    const smoothed = ringPower[slot];
    smoothed[0] = (2 * power[0] + power[1]) / 3;
    for (let k = 1; k < bins - 1; k++) smoothed[k] = (power[k - 1] + 2 * power[k] + power[k + 1]) / 4;
    smoothed[bins - 1] = (power[bins - 2] + 2 * power[bins - 1]) / 3;
    if (t >= LOOK) finalize(t - LOOK, t);
    if (t % 256 === 255) progress(256 * hop);
  }
  for (let u = Math.max(0, total - LOOK); u < total; u++) finalize(u, total - 1);
  progress((total % 256) * hop);
}
