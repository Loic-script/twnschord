// Copie le module FFmpeg (onglet Bruit) de node_modules vers public/ffmpeg/<version>/ : le site le sert
// lui-même — pas de dépendance à un CDN, et le service worker peut le garder pour le hors-ligne.
// Lancé avant `npm run dev` et `npm run build`. Le dossier copié n'est pas versionné (.gitignore).
// La version doit rester celle de FFMPEG_VERSION dans src/lib/audio/noiseIO.ts.
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";

const root = new URL("../", import.meta.url);
const core = new URL("node_modules/@ffmpeg/core/", root);
const { version } = JSON.parse(await readFile(new URL("package.json", core), "utf8"));
const target = new URL(`public/ffmpeg/${version}/`, root);
await mkdir(target, { recursive: true });

for (const name of ["ffmpeg-core.js", "ffmpeg-core.wasm"]) {
  const from = new URL(`dist/esm/${name}`, core);
  const to = new URL(name, target);
  const [a, b] = await Promise.all([stat(from), stat(to).catch(() => null)]);
  if (b && b.size === a.size && b.mtimeMs >= a.mtimeMs) continue;
  await copyFile(from, to);
  console.log(`FFmpeg ${version} : ${name} copié (${(a.size / 1e6).toFixed(1)} Mo)`);
}
