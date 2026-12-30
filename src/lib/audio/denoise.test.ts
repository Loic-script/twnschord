import { describe, expect, it } from "vitest";
import { DEFAULT_DENOISE, denoise, detectHum, mergeRanges, type DenoiseSettings } from "./denoise";

const SR = 48000;

/** Bruit blanc reproductible (générateur congruentiel), amplitude ±a. */
function noise(length: number, a: number, seed = 1): Float32Array {
  const out = new Float32Array(length);
  let s = seed;
  for (let i = 0; i < length; i++) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    out[i] = ((s / 4294967296) * 2 - 1) * a;
  }
  return out;
}

const sine = (length: number, freq: number, a: number, from = 0) => {
  const out = new Float32Array(length);
  for (let i = from; i < length; i++) out[i] = a * Math.sin((2 * Math.PI * freq * i) / SR);
  return out;
};

const add = (...parts: Float32Array[]) => {
  const out = new Float32Array(parts[0].length);
  for (const p of parts) for (let i = 0; i < out.length; i++) out[i] += p[i];
  return out;
};

/** Énergie moyenne (en dB) entre deux instants. */
function levelDb(x: Float32Array, from: number, to: number): number {
  let sum = 0;
  const a = Math.round(from * SR);
  const b = Math.round(to * SR);
  for (let i = a; i < b; i++) sum += x[i] * x[i];
  return 10 * Math.log10(sum / (b - a) + 1e-20);
}

/** Amplitude de la composante à `f` Hz entre deux instants (projection sur un sinus et un cosinus). */
function amplitude(x: Float32Array, f: number, from: number, to: number): number {
  let re = 0;
  let im = 0;
  const a = Math.round(from * SR);
  const b = Math.round(to * SR);
  for (let i = a; i < b; i++) {
    re += x[i] * Math.cos((2 * Math.PI * f * i) / SR);
    im += x[i] * Math.sin((2 * Math.PI * f * i) / SR);
  }
  return (2 * Math.hypot(re, im)) / (b - a);
}

const db = (ratio: number) => 20 * Math.log10(ratio);

const settings = (over: Partial<DenoiseSettings>): DenoiseSettings => ({ ...DEFAULT_DENOISE, hum: "off", ...over });

describe("réduction du bruit", () => {
  it("rend le signal intact quand rien n'est à retirer", () => {
    const original = add(sine(SR * 2, 440, 0.3), noise(SR * 2, 0.01));
    const x = original.slice();
    denoise([x], SR, [{ start: 0, end: 2 }], null, settings({ strength: 0, rumble: false }));
    expect(x).toEqual(original);
  });

  it("baisse fortement le souffle et garde la note", () => {
    // 1 s de bruit seul, puis 2 s de note (La 440) dans le même bruit.
    const length = SR * 3;
    const hiss = noise(length, 0.05);
    const tone = sine(length, 440, 0.3, SR);
    const x = add(hiss, tone);
    denoise([x], SR, [{ start: 0, end: 3 }], { start: 0, end: 1 }, settings({ strength: 0.8 }));

    const before = levelDb(hiss, 0.1, 0.9);
    expect(levelDb(x, 0.1, 0.9)).toBeLessThan(before - 15);
    // La note garde son niveau (à 1 dB près), et ce qui reste ressemble à la note seule.
    expect(Math.abs(levelDb(x, 1.5, 2.5) - levelDb(tone, 1.5, 2.5))).toBeLessThan(1);
    const residue = new Float32Array(length);
    for (let i = 0; i < length; i++) residue[i] = x[i] - tone[i];
    expect(levelDb(residue, 1.5, 2.5)).toBeLessThan(levelDb(hiss, 1.5, 2.5) - 6);
  });

  it("trouve seul le profil du bruit quand aucun passage n'est donné", () => {
    const length = SR * 4;
    const hiss = noise(length, 0.05, 7);
    // Note qui s'arrête par moments, comme une voix entre des pauses.
    const tone = sine(length, 330, 0.3);
    for (let i = 0; i < length; i++) if (Math.floor(i / (SR / 2)) % 2 === 1) tone[i] = 0;
    const x = add(hiss, tone);
    const result = denoise([x], SR, [{ start: 0, end: 4 }], null, settings({ strength: 0.8 }));
    expect(result.profile).toBe("auto");
    expect(levelDb(x, 0.6, 0.9)).toBeLessThan(levelDb(hiss, 0.6, 0.9) - 10);
  });

  it("ne touche à rien en dehors des passages choisis", () => {
    const length = SR * 4;
    const original = add(noise(length, 0.05, 3), sine(length, 220, 0.2));
    const x = original.slice();
    denoise([x], SR, [{ start: 1, end: 2 }], null, settings({ strength: 1, rumble: true }));
    // Avant 1 s et après 2 s (fondus de 20 ms compris), le signal est identique au bit près.
    for (const [from, to] of [
      [0, SR - 0.03 * SR],
      [2 * SR + 0.03 * SR, length],
    ]) {
      for (let i = from; i < to; i++) expect(x[i]).toBe(original[i]);
    }
    // Au milieu du passage, le bruit a baissé.
    expect(levelDb(x, 1.2, 1.8)).toBeLessThan(levelDb(original, 1.2, 1.8));
  });

  it("traite deux canaux sans les mélanger", () => {
    const length = SR * 2;
    const left = add(noise(length, 0.04, 11), sine(length, 440, 0.3));
    const right = add(noise(length, 0.04, 12), sine(length, 660, 0.3));
    const l = left.slice();
    const r = right.slice();
    denoise([l, r], SR, [{ start: 0, end: 2 }], null, settings({ strength: 0 }));
    // Sans réduction, le passage par les spectres couplés rend chaque canal tel quel.
    expect(l).toEqual(left);
    expect(r).toEqual(right);

    denoise([l, r], SR, [{ start: 0, end: 2 }], null, settings({ strength: 0.8 }));
    // Le La reste à gauche, le Mi à droite.
    const tone = (x: Float32Array, f: number) => {
      let re = 0;
      let im = 0;
      for (let i = SR / 2; i < SR * 1.5; i++) {
        re += x[i] * Math.cos((2 * Math.PI * f * i) / SR);
        im += x[i] * Math.sin((2 * Math.PI * f * i) / SR);
      }
      return Math.hypot(re, im) / SR;
    };
    expect(tone(l, 440)).toBeGreaterThan(tone(l, 660) * 20);
    expect(tone(r, 660)).toBeGreaterThan(tone(r, 440) * 20);
  });

  it("retire le ronflement du secteur et garde la note", () => {
    const length = SR * 3;
    const hum = add(sine(length, 50, 0.1), sine(length, 100, 0.05), sine(length, 150, 0.04), sine(length, 200, 0.03));
    const tone = sine(length, 440, 0.2);
    const x = add(hum, tone, noise(length, 0.002, 5));
    const result = denoise([x], SR, [{ start: 0, end: 3 }], null, settings({ strength: 0, hum: "auto" }));
    expect(result.hum).toBe(50);
    // Chaque raie du ronflement perd au moins 30 dB ; la note garde son niveau.
    for (const [f, a] of [
      [50, 0.1],
      [100, 0.05],
      [150, 0.04],
      [200, 0.03],
    ]) {
      expect(db(amplitude(x, f, 1, 2.5) / a)).toBeLessThan(-30);
    }
    expect(Math.abs(db(amplitude(x, 440, 1, 2.5) / 0.2))).toBeLessThan(0.5);
  });

  it("coupe le grondement grave", () => {
    const length = SR * 2;
    const x = add(sine(length, 30, 0.2), sine(length, 440, 0.2));
    denoise([x], SR, [{ start: 0, end: 2 }], null, settings({ strength: 0, rumble: true }));
    // Passe-haut du 4e ordre à 80 Hz : (30/80)^4, soit environ −34 dB à 30 Hz ; rien à 440 Hz.
    expect(db(amplitude(x, 30, 1, 1.9) / 0.2)).toBeLessThan(-30);
    expect(Math.abs(db(amplitude(x, 440, 1, 1.9) / 0.2))).toBeLessThan(0.5);
  });
});

describe("ronflement", () => {
  const ranges: [number, number][] = [[0, SR * 4]];

  it("reconnaît 50 Hz et 60 Hz", () => {
    const length = SR * 4;
    const at = (f: number) => add(sine(length, f, 0.05), sine(length, 2 * f, 0.03), sine(length, 3 * f, 0.02), noise(length, 0.01, 9));
    expect(detectHum([at(50)], SR, ranges)).toBe(50);
    expect(detectHum([at(60)], SR, ranges)).toBe(60);
  });

  it("ne voit rien dans un simple bruit ou une note", () => {
    const length = SR * 4;
    expect(detectHum([noise(length, 0.05, 4)], SR, ranges)).toBeNull();
    expect(detectHum([add(sine(length, 440, 0.2), noise(length, 0.01, 2))], SR, ranges)).toBeNull();
  });
});

describe("passages", () => {
  it("trie, borne et fusionne", () => {
    expect(
      mergeRanges(
        [
          { start: 3, end: 4 },
          { start: 0.5, end: 1.5 },
          { start: 1, end: 2 },
          { start: 9, end: 12 },
          { start: 5, end: 5 },
        ],
        10,
        100,
      ),
    ).toEqual([
      [5, 20],
      [30, 40],
      [90, 100],
    ]);
  });
});
