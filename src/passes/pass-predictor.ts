import type { PassRequest, PassResponse, PassPartial, SatellitePass, PassProgress } from './pass-types';

export class PassPredictor {
  private worker: Worker | null = null;
  private computing = false;
  private streaming = false;
  private partialPasses: SatellitePass[] = [];

  onResult: ((passes: SatellitePass[]) => void) | null = null;
  onPartial: ((passes: SatellitePass[]) => void) | null = null;
  onProgress: ((percent: number) => void) | null = null;
  onError: (() => void) | null = null;

  private fail(error: unknown) {
    // Retire a worker that failed while idle without erasing a completed list.
    if (!this.computing) { this.dispose(); return; }
    console.warn('Pass predictor worker error:', error);
    this.dispose();
    this.onError?.();
  }

  private append(batch: SatellitePass[]) {
    // Published arrays are immutable snapshots. A stable sort keeps equal
    // rise times in request order, even across batch boundaries.
    this.partialPasses = this.partialPasses.concat(batch).sort((a, b) => a.aosEpoch - b.aosEpoch);
    return this.partialPasses;
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('./pass-worker.ts', import.meta.url),
        { type: 'module' },
      );
      const worker = this.worker;
      worker.onmessage = (e: MessageEvent<PassResponse | PassPartial | PassProgress>) => {
        if (worker !== this.worker || !this.computing) return;
        if (e.data.type === 'result') {
          const { passes, previousCount } = e.data;
          if (previousCount != null && previousCount !== this.partialPasses.length) {
            this.fail(new Error('Incomplete pass forecast'));
            return;
          }
          const result = previousCount == null ? passes : this.append(passes);
          this.computing = false;
          this.streaming = false;
          this.partialPasses = [];
          this.onResult?.(result);
        } else if (e.data.type === 'partial' && this.streaming) {
          // The panel may close mid-scan. Still retain the prefix for onResult.
          const rows = this.append(e.data.passes);
          this.onPartial?.(rows);
        } else if (e.data.type === 'progress') {
          this.onProgress?.(e.data.percent);
        }
      };
      worker.onmessageerror = () => {
        if (worker === this.worker) this.fail(new Error('Unreadable pass forecast'));
      };
      worker.onerror = (e) => {
        if (worker !== this.worker) return;
        this.fail(e.message ?? e);
      };
    }
    return this.worker;
  }

  compute(request: PassRequest) {
    // Terminate stale computation if still running
    if (this.computing) this.dispose();
    this.computing = true;
    this.partialPasses = [];
    try {
      this.streaming = this.onPartial !== null;
      this.ensureWorker().postMessage({ ...request, streamPartials: this.streaming });
    } catch (error) {
      this.fail(error);
    }
  }

  isComputing(): boolean {
    return this.computing;
  }

  dispose() {
    this.worker?.terminate();
    this.worker = null;
    this.computing = false;
    this.streaming = false;
    this.partialPasses = [];
  }
}
