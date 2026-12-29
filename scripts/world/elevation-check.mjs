// node scripts/world/elevation-check.mjs. Exercise real observer wiring with
// controlled downloads. A sparse grid avoids reading network or user data.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transformSync } from 'esbuild';
import { fixture } from './command-fixture.mjs';

const app = readFileSync('src/app.ts', 'utf8');
function between(first, last) {
  const start = app.indexOf(first), end = app.indexOf(last, start);
  assert.ok(start >= 0 && end > start);
  return app.slice(start, end);
}
const setup = between('observerStore.load();', 'this.orreryCtrl.updatePlanetPickerUI();');
const drag = between('private tryStartObserverDrag(', 'private exitSatLock()');
const { code } = transformSync(`new class { start() { ${setup} } ${drag} }()`, { loader: 'ts', target: 'es2022' });

const grid = new ArrayBuffer(4320 * 2160 * 2);
const samples = new DataView(grid);
// Exact points on the equator. The map wraps at zero longitude.
samples.setInt16(1080 * 4320 * 2, 100);
samples.setInt16((1080 * 4320 + 4319) * 2, 200);
const valid = { ok: true, arrayBuffer: async () => grid };

function visit(lite = false) {
  const data = new Map([['orbital_lite_mode', String(lite)]]);
  const f = fixture(false, false, { data });
  const calls = [];
  f.page.fetch = url => {
    const request = Promise.withResolvers();
    calls.push({ url, ...request });
    return request.promise;
  };
  const controls = runInNewContext(code, {
    DEG2RAD: Math.PI / 180, observerStore: f.observer, uiStore: f.ui, feedbackStore: { fire() {} }, FeedbackEvent: {},
  });
  controls.forecasts = { selected: {}, nearby: {}, watchInputs: () => () => {} };
  controls.updateObserverMarker = () => {};
  controls.timeSystem = { getGmstDeg: () => 0 };
  controls.cfg = { earthRotationOffset: 0 };
  controls.cursorSurface = () => f.ui.cursorLatLon;
  controls.hitTestObserver = () => false;
  controls.start();
  assert.equal(controls.tryStartObserverDrag(), false);
  assert.equal(calls.length, 0, 'loading Earth or missing the pin requested terrain');
  return { ...f, calls, controls, data };
}

// A click on the altitude button can precede the end of Observer's preload.
// Bad status, broken body and offline failures must leave the value untouched.
{
  const { observer, calls, destroy } = visit();
  observer.setLocation({ lat: 0, lon: -1 / 24, alt: 47 });
  for (const bad of [{ ok: false, arrayBuffer: async () => grid },
    { ok: true, arrayBuffer: async () => new ArrayBuffer(10) }, null]) {
    const pending = observer.prepareElevation();
    observer.lookupAltitude();
    assert.equal(observer.altitudeStatus, 'loading');
    assert.equal(observer.prepareElevation(), pending);
    if (bad) calls.at(-1).resolve(bad);
    else calls.at(-1).reject(new Error('offline'));
    await pending;
    assert.equal(observer.altitudeStatus, 'unavailable');
    assert.equal(observer.location.alt, 47);
  }
  // Reopening after reconnecting clears the error once the grid is ready,
  // without replaying the failed lookup or changing the previous altitude.
  const pending = observer.prepareElevation();
  calls.at(-1).resolve(valid);
  await pending;
  assert.equal(observer.altitudeStatus, 'idle');
  assert.equal(observer.location.alt, 47);
  observer.lookupAltitude();
  assert.equal(observer.location.alt, 150, 'interpolate across the longitude seam');
  assert.equal(calls.length, 4);
  assert.ok(calls.every(call => call.url === '/data/elevation.bin'));
  destroy();
}

// A long drag starts one transfer and corrects only the last pin position.
{
  const { observer, controls, calls, data, ui, destroy } = visit();
  controls.hitTestObserver = () => true;
  assert.equal(controls.tryStartObserverDrag(), true);
  for (const lon of [20, 10, 0]) {
    ui.cursorLatLon = { lat: 0, lon };
    controls.handleObserverDrag();
    assert.equal(observer.location.lon, lon);
  }
  assert.equal(observer.location.alt, 0);
  const pending = observer.prepareElevation();
  assert.equal(calls.length, 1);
  calls[0].resolve(valid);
  await pending;
  assert.equal(JSON.parse(data.get('orbital_observer')).alt, 100);
  ui.cursorLatLon = { lat: 0, lon: -1 / 24 };
  controls.handleObserverDrag();
  assert.equal(observer.location.alt, 150);
  destroy();
}

// Even an edit that has not blurred supersedes an explicit lookup. A sensor
// reading stays usable during the download, and a later choice always wins.
for (const edit of ['typing', 'manual', 'newer GPS', 'automatic', 'explicit']) {
  const { observer, calls, page, destroy } = visit();
  const pending = observer.prepareElevation();
  observer.setFromSurface(0, 0, 73);
  assert.equal(observer.location.alt, 73);
  if (edit === 'typing') {
    observer.lookupAltitude();
    observer.cancelLocationRequest();
  }
  if (edit === 'explicit') observer.lookupAltitude();
  if (edit === 'manual') observer.setLocation({ alt: 85 });
  if (edit === 'newer GPS') {
    page.navigator.geolocation = { getCurrentPosition() {} };
    observer.requestLocation(() => {});
  }
  calls[0].resolve(valid);
  await pending;
  assert.equal(observer.location.alt, ['automatic', 'explicit'].includes(edit) ? 100 : edit === 'manual' ? 85 : 73);
  assert.equal(observer.altitudeStatus, 'idle');
  assert.equal(observer.locating, edit === 'newer GPS');
  destroy();
}

{
  const { observer, calls, destroy } = visit(true);
  await observer.prepareElevation();
  observer.setFromSurface(0, 0, 62);
  observer.lookupAltitude();
  assert.equal(observer.location.alt, 62);
  assert.equal(observer.altitudeStatus, 'unavailable');
  assert.equal(calls.length, 0);
  destroy();
}
console.log('Elevation deferred, single transfer, retry, altitude edits, drag and lite mode passed.');
