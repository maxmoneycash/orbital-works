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

/** The longest slice, ms: while somebody is looking, and in a tab nobody sees. */
const MOST = 60;
const MOST_HIDDEN = 400;

/**
 * Returns a `tick()` that yields to the event loop only when the current slice has run longer
 * than `budgetMs`. Call it inside hot loops (once per row, not per element).
 *
 * Where the page has a lot else to do, every turn is a long wait for the next one. The slices grow with that wait then,
 * or a slow computer would spend nearly all of the time waiting.
 */
export function makeSlicer(budgetMs = 10) {
  let budget = budgetMs;
  let sliceStart = performance.now();
  return async function tick(): Promise<void> {
    const now = performance.now();
    if (now - sliceStart < budget) return;
    await nextTask();
    sliceStart = performance.now();
    budget = Math.max(budgetMs, Math.min((sliceStart - now) * 0.8, document.hidden ? MOST_HIDDEN : MOST));
  };
}

export type Slicer = ReturnType<typeof makeSlicer>;
