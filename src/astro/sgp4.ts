import { propagate, type SatRec } from 'satellite.js';

// satellite.js reads the timestamp synchronously. Reuse one Date in each
// thread without changing how the tracker and pass scans round their times.
const sample = new Date(0);
export function propagateAtMillis(satrec: SatRec, ms: number) {
  sample.setTime(ms);
  return propagate(satrec, sample);
}
