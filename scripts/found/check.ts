/** Is everything that people found where it should be, and can it be shown? Files, words, places, lines and crowds.   npx tsx scripts/found/check.ts */
import fs from 'node:fs';
import vm from 'node:vm';
import { PLACES, type Find } from '../../src/voyage/places';
import { FOUND, entries, checked, asOf, many, report, tell } from '../../src/voyage/found';

let bad = 0; const is = (ok: boolean, what: string) => { if (!ok) { bad++; console.log('  NOT', what); } }, dir = 'public/voyage', size = (f: string) => (fs.existsSync(`${dir}/${f}`) ? fs.statSync(`${dir}/${f}`).size : 0), wcs = JSON.parse(fs.readFileSync('scripts/found/wcs.json', 'utf8'));
is(entries >= 30 && checked > 0 && checked < entries && /^20\d\d-\d\d-\d\d$/.test(asOf), 'how many reports, how many checked, as of when'); is(many(16986) === '17,000' && many(254) === '254', 'numbers as they are said');
const routes = fs.readFileSync('vercel.json', 'utf8'); is(routes.includes(`/found/:place(${FOUND.map((p) => p.id).join('|')})`), 'an address for every picture');
// A picture link should skip the pad before the app even starts.
const door = fs.readFileSync('index.html', 'utf8').match(/<script>(\(function\(\)\{var q=new URLSearchParams[\s\S]*?)<\/script>/)![1];
for (const pathname of ['/found', '/found/', '/found/old-name', ...FOUND.map(p => '/found/' + p.id)]) {
  const dataset: Record<string, string> = {};
  vm.runInNewContext(door, { URLSearchParams, location: { pathname, search: '?on=star' }, window: {}, document: { documentElement: { dataset } } });
  is(dataset.at === 'deep' && !dataset.door, 'the front door stays out of the way on ' + pathname);
}
const reports = new Set<string>();
for (const p of FOUND) {
  const before = bad, ids = new Set<string>(), base = PLACES.find((x) => x.id === p.id)!; is(!!p.people && !p.lap && p.finds.length > 0 && p.line.length < 80 && p.line !== base.line, `${p.id}: a place of its own, without a lap`); is(!!base.lap && !base.people, `${p.id}: and NASA's as it was`); is(wcs[p.id]?.miss < 1, `${p.id}: the sky fitted to it`); is(size(`${p.id}/found/og.jpg`) > 2e4, `${p.id}: a card to share`);
  for (const f of p.finds as Find[]) {
    is(!ids.has(f.id) && !/^[sgb]\d+$/.test(f.id) && /^[a-z]+$/.test(f.id), `${p.id}/${f.id}: a name of its own`); ids.add(f.id); for (const e of [f.entry!, ...(f.also ?? [])]) reports.add(e);
    is(f.x > 0.005 && f.x < 0.995 && f.y > 0.005 && f.y < 0.995 && f.w > 0 && f.w < 0.3, `${p.id}/${f.id}: inside the picture`); is(f.title.length <= 27 && f.text.length <= 135 && /[.]$/.test(f.text) && !/["'–—]/.test(f.title + f.text), `${p.id}/${f.id}: short, and set as it should be (${f.title.length}, ${f.text.length})`);
    is(!!f.by && f.by.length < 48 && !!f.entry && report(f.entry!).startsWith('https://skydex.org/') && (f.seen === '' || /\.$/.test(f.seen!)), `${p.id}/${f.id}: who found it, who checked it, and the report`);
    if (f.near) is(size(`${p.id}/found/${f.id}.webp`) > 900 && f.near < 0.03 && f.near > 0.8 * f.w * 0.9, `${p.id}/${f.id}: its close-up`);
    if (f.line) is(f.line.y.length === 96 && Math.min(...f.line.y) >= 0 && Math.max(...f.line.y) <= 100 && Math.max(...f.line.y) - Math.min(...f.line.y) > 15 && f.line.secs >= 5 && (f.line.dots ?? []).every(([a, b]) => a >= 0 && a <= 1 && b >= 0 && b <= 100), `${p.id}/${f.id}: a line that can be drawn`);
  }
  for (const [a, b, c, d] of p.people!.paths ?? []) is([a, b, c, d].every((n) => n > 0 && n < 1) && Math.hypot(c - a, d - b) < 0.01, `${p.id}: a path inside the picture`);
  let crowd = '';
  if (p.people!.stars) {
    const b = fs.readFileSync(`${dir}/${p.id}/found/stars.bin`), r = new Uint16Array(b.buffer, b.byteOffset, b.length / 2), n = r.length / 11; is(Number.isInteger(n) && n > 100, `${p.id}: whole stars (${n})`); let wrong = 0; const kinds = new Set<number>();
    for (let i = 0; i < n; i++) { const o = i * 11, kind = r[o + 5], t = tell({ u: 0, v: 0, hours: r[o + 2] / 3000, kind, name: null, again: r[o + 8] >> 5 }); kinds.add(kind); if (!r[o] || !r[o + 1] || r[o + 2] < 200 || kind > 10 || !t.title || !t.text || /undefined|NaN/.test(t.title + t.text + t.seen) || !ids.has(t.of)) wrong++; }
    is(!wrong, `${p.id}: every star can be told about (${wrong} cannot)`); crowd = `, ${n} stars of ${kinds.size} kinds`;
  } else is(!size(`${p.id}/found/stars.bin`), `${p.id}: no stars that nobody asks for`);
  const own = new Set(['stars.bin', 'og.jpg', ...p.finds.filter((f) => f.near).map((f) => `${f.id}.webp`)]); for (const f of fs.readdirSync(`${dir}/${p.id}/found`)) is(own.has(f), `${p.id}: ${f} belongs to something`);
  console.log(bad === before ? 'ok  ' : 'BAD ', p.id.padEnd(8), `${p.finds.length} finds, ${p.finds.filter((f) => f.near).length} close-ups, ${p.finds.filter((f) => f.line).length} lines${crowd}, ${many(p.people!.count)} on the door`);
}
is(reports.size === entries, `${reports.size} reports, and ${entries} counted`);
console.log(bad ? `${bad} wrong` : 'all good'); process.exit(bad ? 1 : 0);
