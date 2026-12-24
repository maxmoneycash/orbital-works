/**
 * Command's sound cues, checked without a speaker: real missions are flown and
 * every moment that should be heard is, once, and nothing is left sounding.
 *
 *   npx tsx scripts/command-sounds.ts
 */
import { Sim, SCENARIOS, type Config } from '../src/game/sim';
import { MissionEars, type SoundCue } from '../src/game/sound-cues';

const T0 = Date.UTC(2026, 11, 19, 6) / 1000;
let failed = 0;
const check = (name: string, ok: boolean, got: unknown = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${got === '' ? '' : `  (${String(got)})`}`); };

function fly(id: string, speed: number, act: (s: Sim) => void = () => {}) {
  const cfg: Config = { altKm: id === 'first-watch' ? 550 : 450, incDeg: 75, stations: ['svalbard', 'awarua'] };
  const sim = new Sim(cfg, T0, undefined, true, SCENARIOS.find((s) => s.id === id)!), ears = new MissionEars();
  const n: Partial<Record<SoundCue, number>> = {};
  let wall = 0, threat = 0, most = 0, contacts = 0, was = '';
  while (!sim.outcome && wall < 1e5) {
    wall += 1 / 60;
    const c = sim.contact?.id ?? ''; if (c && c !== was) contacts++; was = c;
    act(sim);
    const { cues, held } = ears.hear(sim, null, wall, false);
    cues.forEach((x) => (n[x] = (n[x] ?? 0) + 1));
    threat = Math.max(threat, held.threat); most = Math.max(most, cues.length);
    sim.advanceTo(sim.t + speed / 60);
  }
  const end = ears.hear(sim, null, wall + 1, false);
  end.cues.forEach((x) => (n[x] = (n[x] ?? 0) + 1));
  return { sim, n, threat, most, contacts, end, ears };
}

const a = fly('first-watch', 60);
console.log(a.sim.outcome, JSON.stringify(a.n), 'most at once', a.most);
check('launch is heard once', a.n.orbit === 1, a.n.orbit);
check('every picture has its shutter', a.n.shutter === a.sim.shots, `${a.n.shutter} of ${a.sim.shots}`);
check('each dazzle is heard', (a.n.dazzle ?? 0) === a.sim.hits, `${a.n.dazzle} of ${a.sim.hits}`);
check('the inspector is announced, and arrives', a.n.found === 1 && (a.n.arrival ?? 0) >= 1);
check('its pulse comes up as it closes', a.threat > 0.9, a.threat.toFixed(2));
check('the ending is heard once, and nothing is held after it', (a.n.win ?? 0) + (a.n.lose ?? 0) === 1 && Object.values(a.end.held).every((x) => x === 0));

const b = fly('first-watch', 600);
check('at 600x contacts do not pile up', (b.n.contact ?? 0) < b.contacts, `${b.n.contact} of ${b.contacts} contacts`);

let sent = false;
const c = fly('first-watch', 60, (s) => { if (!sent && s.t - s.t0 > 3600) { sent = true; s.order('raise'); s.order('shutter-close'); } });
check('an order, its burn and the cover are heard', !!c.n.order && c.n.burn === 1 && c.n.cover === 1, JSON.stringify(c.n));

const e = new MissionEars(), half = new Sim({ altKm: 550, incDeg: 75, stations: ['svalbard'] }, T0, undefined, true, SCENARIOS[0]);
half.advanceTo(T0 + 9000);
check('a mission picked up part way is not a launch', e.hear(half, null, 1, false).cues.length === 0);
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
