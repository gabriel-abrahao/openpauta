// Copies the MuseScore file reader (webmscore, MuseScore's engine compiled to WebAssembly)
// into public/mscz/ so it is served next to the app and loaded only when a .mscz/.mscx file
// is imported. Runs automatically before `npm run dev` / `npm run build`.
import { copyFileSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'node_modules', 'webmscore');
const out = join(root, 'public', 'mscz');
// webmscore.mjs loads these three files from its own directory.
const FILES = ['webmscore.mjs', 'webmscore.lib.wasm', 'webmscore.lib.data', 'webmscore.lib.mem.wasm'];

mkdirSync(out, { recursive: true });
let total = 0;
for (const f of FILES) {
  copyFileSync(join(src, f), join(out, f));
  total += statSync(join(out, f)).size;
}
const version = JSON.parse(readFileSync(join(src, 'package.json'), 'utf8')).version;
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ version, files: FILES, totalBytes: total }, null, 1));
console.log(`webmscore ${version} copied to public/mscz (${(total / 1e6).toFixed(1)} MB)`);
