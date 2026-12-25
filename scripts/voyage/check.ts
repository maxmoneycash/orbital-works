/** Is every one of Roman's pictures whole? Files, sizes, and the same things in the same order in the app and in the scripts.   npx tsx scripts/voyage/check.ts */
import fs from 'node:fs';
import { PLACES } from '../../src/voyage/places';

const dir = 'public/voyage', made = JSON.parse(fs.readFileSync('scripts/voyage/places.json', 'utf8')) as Record<string, { finds?: { id: string; x: number; y: number; w: number; near?: number; z?: number }[] }>;
let bad = 0; const is = (ok: boolean, what: string) => { if (!ok) { bad++; console.log('  NOT', what); } };
const size = (f: string) => (fs.existsSync(`${dir}/${f}`) ? fs.statSync(`${dir}/${f}`).size : 0);
is(size('strip.webp') > 0 && size('og.jpg') > 0, 'the strip and the shared card');
for (const p of PLACES) {
  const before = bad, meta = JSON.parse(fs.readFileSync(`${dir}/${p.id}/place.json`, 'utf8')), list = made[p.id]?.finds;
  for (const f of ['picture.webp', 'card.webp', 'thumb.webp', 'gas.webp', 'form.webp', 'og.jpg']) is(size(`${p.id}/${f}`) > 0, `${p.id}/${f}`);
  is(size(`${p.id}/stars.bin`) === meta.stars * 10, `${p.id}: ${meta.stars} stars in stars.bin`);
  if (meta.galaxies) is(size(`${p.id}/galaxies.bin`) === meta.galaxies * 40 && size(`${p.id}/atlas.webp`) > 0, `${p.id}: ${meta.galaxies} galaxies`);
  if (meta.glare) is(size(`${p.id}/glare.bin`) === meta.glare[0] ** 2 * meta.glare[1], `${p.id}: the coronagraph's movie`);
  is(p.finds.length === meta.finds.length || !!meta.glare, `${p.id}: a depth for every find`);
  p.finds.forEach((f, i) => {
    is(size(`${p.id}/${f.id}.webp`) > 0, `${p.id}/${f.id}.webp`); is(f.x > 0 && f.x < 1 && f.y > 0 && f.y < 1 && f.w > 0, `${f.id} inside the picture`); is(f.text.length < 210, `${f.id}: short enough to read (${f.text.length})`);
    if (f.near) { const n = size(`${p.id}/${f.id}-stars.bin`); is(size(`${p.id}/${f.id}-near.webp`) > 0 && n > 0 && n % 10 === 0, `${f.id}: its full-size picture and stars`); }
    const m = list?.[i]; if (list) is(m?.id === f.id && Math.abs(m.x - f.x) < 0.02 && Math.abs(m.y - f.y) < 0.02 && m.w === f.w && (m.near ?? 0) === (f.near ?? 0), `${p.id}: ${f.id} the same in places.json (${JSON.stringify(m)})`);
  });
  is(p.wide.length > 4 && p.ly > 0, `${p.id}: how wide`);
  const total = fs.readdirSync(`${dir}/${p.id}`).reduce((n, f) => n + size(`${p.id}/${f}`), 0), first = ['place.json', 'gas.webp', 'form.webp', 'stars.bin', 'galaxies.bin', 'atlas.webp', 'glare.bin', 'picture.webp'].reduce((n, f) => n + size(`${p.id}/${f}`), 0);
  is(first < 2.6e6, `${p.id}: light enough to open on a phone (${(first / 1e6).toFixed(1)} MB)`);
  console.log(bad === before ? 'ok  ' : 'BAD ', p.id.padEnd(8), `${p.finds.length} finds, ${meta.stars} stars${meta.galaxies ? `, ${meta.galaxies} galaxies` : ''}, ${(first / 1e6).toFixed(2)} MB to open, ${(total / 1e6).toFixed(2)} MB in all`);
}
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
