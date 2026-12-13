// One-time helper: vendors the Noto Serif / Noto Sans / Noto Sans Tamil (SIL OFL 1.1) WOFF2 subsets
// so certificate rendering never depends on a network connection at issuance time.
import fs from 'node:fs';
import path from 'node:path';

const css = fs.readFileSync(process.argv[2], 'utf8');
const outDir = path.resolve('server/assets/fonts');
fs.mkdirSync(outDir, { recursive: true });

const blocks = [...css.matchAll(/\/\*\s*([a-z-]+)\s*\*\/\s*@font-face\s*\{([^}]+)\}/g)];
const keep = new Set(['latin', 'latin-ext', 'tamil']);
const out = [];
for (const [, subset, body] of blocks) {
  if (!keep.has(subset)) continue;
  const family = /font-family:\s*'([^']+)'/.exec(body)[1];
  const weight = /font-weight:\s*(\d+)/.exec(body)[1];
  const url = /url\(([^)]+)\)/.exec(body)[1];
  const range = /unicode-range:\s*([^;]+);/.exec(body)[1];
  const file = `${family.replace(/\s+/g, '')}-${weight}-${subset}.woff2`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed ${url}`);
  fs.writeFileSync(path.join(outDir, file), Buffer.from(await res.arrayBuffer()));
  out.push({ family, weight: Number(weight), subset, file, unicodeRange: range.trim() });
}
fs.writeFileSync(path.join(outDir, 'fonts.json'), JSON.stringify(out, null, 2));
console.log(`Vendored ${out.length} font subsets into ${outDir}`);
