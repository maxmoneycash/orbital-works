/** Run with npx tsx scripts/passes/stream-check.ts. Use the real worker
 * handler, with controlled delivery and no dependency on machine speed. */
import assert from 'node:assert/strict';
import { serialize } from 'node:v8';
import { orbitOmm } from '../../src/game/sim';
import { PassPredictor } from '../../src/passes/pass-predictor';
import type { PassPartial, PassProgress, PassRequest, PassResponse, SatellitePass } from '../../src/passes/pass-types';

type Reply = PassPartial | PassProgress | PassResponse;
let clock = 0, increment = 250;
Object.defineProperty(globalThis, 'performance', { value: { now: () => (clock += increment) } });
Object.assign(globalThis, { self: {} });
await import('../../src/passes/pass-worker');

class LocalWorker {
  static last: LocalWorker;
  static failPost = false;
  sent!: PassRequest;
  frames: Reply[] = [];
  terminated = false;
  onmessage?: (event: { data: Reply }) => void;
  onmessageerror?: () => void;
  onerror?: (event: { message: string }) => void;
  constructor() { LocalWorker.last = this; }
  postMessage(data: PassRequest) {
    if (LocalWorker.failPost) throw new Error('Failed to post request');
    this.sent = data;
    this.frames = [];
    self.postMessage = (message: Reply) => { this.frames.push(structuredClone(message)); };
    self.onmessage!({ data } as MessageEvent);
  }
  deliver(frames = this.frames) { for (const data of frames) this.onmessage?.({ data }); }
  terminate() { this.terminated = true; }
}
Object.assign(globalThis, { Worker: LocalWorker });

function satellite(i: number) {
  // Every fourth satellite shares an orbit. Equal rise times must remain stable.
  const orbit = { altKm: 525, incDeg: 97, t0: Date.UTC(2026, 11, 31, 12) / 1000, raanDeg: 43 * (i % 4), u0Deg: 25 * (i % 4) };
  const noradId = 99001 + i, name = 'Test ' + i;
  return { noradId, name, omm: orbitOmm(orbit, name, noradId), colorIndex: i, stdMag: null };
}
const req: PassRequest = {
  type: 'compute', satellites: Array.from({ length: 7 }, (_, i) => satellite(i)),
  startEpoch: 26365.5, durationDays: 1, stepMinutes: 3, minElevation: 0,
  observerLat: 51.4769, observerLon: 0, observerAlt: 0,
};
const selected = new PassPredictor(), nearby = new PassPredictor();
const results: SatellitePass[][] = [], partials: SatellitePass[][] = [];
let expected: SatellitePass[] = [];
selected.onResult = rows => { expected = rows; };
nearby.onResult = rows => { results.push(rows); };
nearby.onPartial = rows => { partials.push(rows); };
const start = (predictor: PassPredictor, request = req) => {
  predictor.compute(request);
  return LocalWorker.last;
};
const selectedWorker = start(selected);
const streaming = start(nearby);
assert.equal(req.streamPartials, undefined);
assert.equal(selectedWorker.sent.streamPartials, false);
assert.equal(streaming.sent.streamPartials, true);
assert.equal(selectedWorker.frames.some(m => m.type === 'partial'), false);
assert.ok(streaming.frames.filter(m => m.type === 'partial').length >= 2);
streaming.deliver(); // Finish in reverse request order.
selectedWorker.deliver();
assert.ok(expected.length > 10);
assert.deepEqual(results[0], expected);
const payloads = streaming.frames.filter((m): m is PassPartial | PassResponse => m.type !== 'progress');
const final = payloads.at(-1) as PassResponse;
assert.equal(final.type, 'result');
assert.equal(final.previousCount, expected.length - final.passes.length);
streaming.deliver([payloads[0], final]);
assert.equal(results.length, 1, 'a completed forecast ignores extra replies');
assert.equal(partials.length, payloads.length - 1);
assert.equal(payloads.reduce((n, m) => n + m.passes.length, 0), expected.length);
for (const rows of [...partials, ...results]) {
  assert.deepEqual(rows, [...rows].sort((a, b) => a.aosEpoch - b.aosEpoch || a.satColorIndex - b.satColorIndex));
}
assert.equal(partials[0].length, payloads[0].passes.length);
assert.ok(partials[0].length < partials.at(-1)!.length);
const bytes = payloads.reduce((n, m) => n + serialize(m).byteLength, 0);
const formerBytes = bytes - serialize(final).byteLength
  + serialize({ type: 'partial', passes: final.passes }).byteLength
  + serialize({ type: 'result', passes: expected }).byteLength;
assert.ok(bytes < formerBytes * 0.51);
console.log('ok   selected and streamed results match, stable order and immutable snapshots');
console.log('     V8 payload estimate for ' + expected.length + ' passes: ' + formerBytes + ' → ' + bytes + ' bytes');

increment = 0;
const quick = start(nearby);
assert.equal(quick.frames.some(m => m.type === 'partial'), false);
quick.deliver();
assert.deepEqual(results.at(-1), expected);
const empty = start(nearby, { ...req, satellites: [] });
empty.deliver();
assert.deepEqual(results.at(-1), []);
increment = 500;
const noTail = start(nearby, { ...req, satellites: [satellite(0), { ...satellite(1), omm: undefined }] });
const tail = noTail.frames.at(-1) as PassResponse;
assert.ok(tail.previousCount! > 0 && tail.passes.length === 0);
noTail.deliver();
assert.deepEqual(results.at(-1), expected.filter(row => row.satColorIndex === 0));
console.log('ok   short, empty and empty-tail jobs complete on a reused worker');

let failures = 0;
nearby.onError = () => { failures++; };
const interrupted = start(nearby);
interrupted.deliver(interrupted.frames.slice(0, 2));
const completed = results.length, snapshots = partials.length;
const replacement = start(nearby);
assert.ok(interrupted.terminated);
interrupted.deliver();
interrupted.onerror?.({ message: 'late failure' });
assert.equal(partials.length, snapshots);
assert.equal(results.length, completed);
assert.equal(failures, 0);
nearby.onPartial = null; // Consumer closes while the prefix is still in transit.
replacement.deliver();
assert.deepEqual(results.at(-1), expected);
assert.equal(partials.length, snapshots);
nearby.onPartial = rows => { partials.push(rows); };
nearby.dispose();
assert.ok(replacement.terminated);
console.log('ok   stale messages ignored, detached listeners still get a complete final list');

const warn = console.warn;
try {
  console.warn = () => {};
  LocalWorker.failPost = true;
  start(nearby);
  LocalWorker.failPost = false;
  assert.equal(nearby.isComputing(), false);
  for (const fault of ['missing-prefix', 'decode-error', 'worker-error']) {
    const worker = start(nearby);
    const count = results.length;
    worker.deliver(worker.frames.slice(0, 2));
    if (fault === 'missing-prefix') worker.deliver(worker.frames.slice(-1));
    if (fault === 'decode-error') worker.onmessageerror?.();
    if (fault === 'worker-error') worker.onerror?.({ message: 'simulated' });
    worker.deliver();
    assert.ok(worker.terminated && !nearby.isComputing());
    assert.equal(results.length, count);
  }
} finally { console.warn = warn; }
assert.equal(failures, 4);
start(nearby).deliver();
assert.deepEqual(results.at(-1), expected);
LocalWorker.last.onerror?.({ message: 'idle failure' });
assert.equal(failures, 4, 'an idle worker failure keeps the last successful result');
selected.dispose();
console.log('ok   request, missing-batch, decode and worker errors discard incomplete forecasts and recover');
