// Real Moon startup preferences, history, update tracker, hint and rover save.
// The fixture supplies only browser storage, a shared address and a camera.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Script } from 'node:vm';
import { build } from 'esbuild';

const main = readFileSync('moon/src/main.ts', 'utf8');
const seed = main.slice(main.indexOf('const layers ='), main.indexOf('const loader ='));
const bundle = await build({
  stdin: { resolveDir: process.cwd() + '/moon/src', loader: 'ts', contents: `
    import { data } from './data';
    import { Store } from './state';
    import { loadSetting } from './storage';
    import { readHash, readView } from './ui/urlState';
    export { data, readView };
    export { saveSetting, loadSetting } from './storage';
    export { QualityManager } from './scene/quality';
    export { ControlHint } from './ui/hint';
    export { UpdateTracker } from './ui/updates';
    export { Survey, loadSurvey, forgetSurvey } from './drive/survey';
    export { Quaternion } from 'three';
    const hasRoomForDirectory = () => false;
    export function visit() { ${seed} return { ...store.state, shared }; }
  ` },
  alias: { three: 'three-moon' }, write: false, bundle: true, format: 'cjs', target: 'es2022',
});
const script = new Script(bundle.outputFiles[0].text);
function tab(saved = {}, mode = 'normal', history = {}) {
  const values = new Map(Object.entries(saved).map(([k, v]) => ['mbe:' + k, JSON.stringify(v)]));
  const page = {
    module: {}, URLSearchParams, navigator: { hardwareConcurrency: 4 }, history: { state: history },
    location: new URL('https://fixture.local/moon#asset=starship-hls&year=2031&cam=50,20,3,430,24,10'),
    mode, values,
    get localStorage() {
      if (page.mode === 'blocked') throw new DOMException('Denied', 'SecurityError');
      if (page.mode === 'absent') return undefined;
      return {
        getItem: key => values.get(key) ?? null,
        setItem(key, text) {
          if (page.mode === 'full') throw new DOMException('Full', 'QuotaExceededError');
          values.set(key, text);
        },
      };
    },
  };
  page.window = page;
  script.runInNewContext(page);
  return Object.assign(page, page.module.exports);
}

const failed = [];
const check = (name, fn) => {
  try { fn(); } catch (error) { failed.push(name + ' — ' + error.message); }
};
const { data } = tab();
const ship = data.assets[0];
for (const [key, value] of [
  ['layers', null], ['playback', null], ['graphics-auto', null],
  ['updates:seen', {}], ['updates:seen', 4], ['statuses', {}], ['statuses', { statuses: null }],
  ['statuses', { statuses: { [ship.id]: 'retired' } }],
  ['statuses', { version: data.lastUpdated, changed: { [ship.id]: { from: 'retired', to: ship.status } } }],
]) check(key + ' ' + JSON.stringify(value), () => {
  const t = tab({ [key]: value });
  const s = t.visit();
  assert.equal(s.year, 2031);
  assert.equal(s.shared.selectedId, 'starship-hls');
  assert.equal(t.readView().camera.distance, 430);
  assert.equal(new t.QualityManager(false, () => {}).profile.tier, 'balanced');
  assert.equal(new t.UpdateTracker().statusChangeLabel(ship.id), null);
});
for (const cam of [42, 'old', ',,,,,']) check('older history camera ' + cam, () => {
  const t = tab({}, 'normal', { cam });
  assert.equal(t.readView().camera?.distance, 430);
});
{
  const t = tab({ layers: { grid: true, labels: false }, playback: { speed: 2, loop: true },
    statuses: { statuses: { [ship.id]: 'planned' } }, 'updates:seen': [data.updates[0].id] },
    'full', { cam: '0,10,0,75,20,12' });
  const s = t.visit();
  assert.deepEqual([s.labels, s.holograms, s.grid, s.speed, s.loop], [false, true, true, 2, true]);
  assert.equal(t.readView().camera.distance, 75, 'Back retains a valid last camera');
  const updates = new t.UpdateTracker();
  assert(updates.statusChangeLabel(ship.id));
  assert(!updates.fresh.has(data.updates[0].id));
}

function hint(t) {
  let visible = false;
  const view = new t.ControlHint({ classList: { toggle(_, gone) { visible = !gone; } } },
    { camera: { quaternion: new t.Quaternion() }, distance: 100 }, () => {});
  view.show();
  const shown = visible;
  view.watch(12, false);
  assert(!visible);
  return shown;
}
for (const mode of ['normal', 'absent', 'blocked', 'full']) {
  const t = tab({ 'hint-seen': false }, mode);
  check(mode + ' hint', () => {
    assert(hint(t));
    assert(!hint(t), 'dismissed hint returned');
  });
  check(mode + ' survey', () => {
    const survey = new t.Survey(data.assets.slice(0, 2), () => 0);
    const { x, z } = survey.sites[0];
    survey.update(1, x, z, 1);
    survey.save(x, z, 0);
    assert.equal(t.loadSurvey()?.logged[0], ship.id);
    t.forgetSurvey();
    assert.equal(t.loadSurvey(), null);
  });
  if (mode !== 'normal') assert.equal(t.values.size, 1);
}
{
  const t = tab({ 'hint-seen': true, directory: false }, 'full');
  assert(!hint(t));
  t.saveSetting('directory', true);
  check('latest preference', () => assert.equal(t.loadSetting('directory', false), true));
  t.mode = 'normal';
  t.saveSetting('directory', false);
  assert.equal(t.loadSetting('directory', true), false);
}
assert.deepEqual(failed, []);
console.log('Moon settings, shared views, update history, hint dismissal and survey recovery passed.');
