import type { PassRequest, PassResponse, PassPartial, SatellitePass, PassProgress } from './pass-types';

export class PassPredictor {
  private worker: Worker | null = null;
  private computing = false;
  private partialPasses: SatellitePass[] = [];

  onResult: ((passes: SatellitePass[]) => void) | null = null;
  onPartial: ((passes: SatellitePass[]) => void) | null = null;
  onProgress: ((percent: number) => void) | null = null;
  onError: (() => void) | null = null;

  private fail(error: unknown) {
    console.warn('Pass predictor worker error:', error);
    this.dispose();
    this.onError?.();
  }

  private ensureWorker(): Worker {
    if (!this.worker) {
      this.worker = new Worker(
        new URL('./pass-worker.ts', import.meta.url),
        { type: 'module' },
      );
      const worker = this.worker;
      worker.onmessage = (e: MessageEvent<PassResponse | PassPartial | PassProgress>) => {
        if (worker !== this.worker) return;
        if (e.data.type === 'result') {
          this.computing = false;
          this.partialPasses = [];
          this.onResult?.(e.data.passes);
        } else if (e.data.type === 'partial') {
          if (!this.onPartial) return;
          // Each published batch is a snapshot. Sorting an earlier array in
          // place would move the selection without notifying Svelte.
          this.partialPasses = this.partialPasses.concat(e.data.passes)
            .sort((a, b) => a.aosEpoch - b.aosEpoch);
          this.onPartial(this.partialPasses);
        } else if (e.data.type === 'progress') {
          this.onProgress?.(e.data.percent);
        }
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
      this.ensureWorker().postMessage(request);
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
    this.partialPasses = [];
  }
}
