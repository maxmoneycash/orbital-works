/** Cooperative time-slicing for the boot sequence, so the page stays responsive while the world builds. */

let channel: MessageChannel | null = null;
const waiting: (() => void)[] = [];

/** Resolves on the next macrotask (faster than a clamped `setTimeout(0)`), letting the browser paint and handle input. */
export function nextTask(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof MessageChannel === 'undefined' || document.hidden) {
      window.setTimeout(resolve, 0);
      return;
    }
    if (!channel) {
      channel = new MessageChannel();
      channel.port1.onmessage = () => waiting.shift()?.();
    }
    waiting.push(resolve);
    channel.port2.postMessage(0);
  });
}

export type ProgressFn = (fraction: number, label?: string) => void;

/**
 * Returns a `tick()` that yields to the event loop only when the current slice has run longer
 * than `budgetMs`. Call it inside hot loops (once per row, not per element).
 */
export function makeSlicer(budgetMs = 10) {
  let sliceStart = performance.now();
  return async function tick(): Promise<void> {
    if (performance.now() - sliceStart < budgetMs) return;
    await nextTask();
    sliceStart = performance.now();
  };
}

export type Slicer = ReturnType<typeof makeSlicer>;
