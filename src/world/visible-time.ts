type Page = EventTarget & { readonly hidden: boolean };

/** Delay one piece of setup until the visitor can see it. */
export function whenVisible(page: Page, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    signal?.throwIfAborted();
    if (!page.hidden) return resolve();
    function wake() {
      if (page.hidden && !signal?.aborted) return;
      page.removeEventListener('visibilitychange', wake);
      signal?.removeEventListener('abort', wake);
      if (signal?.aborted) reject(signal.reason);
      else resolve();
    }
    page.addEventListener('visibilitychange', wake);
    signal?.addEventListener('abort', wake);
  });
}

/** Keep at most one set of timers for a mounted view. */
export function whileVisible(page: Page, start: () => () => void) {
  let stop: (() => void) | undefined;
  function update() {
    if (page.hidden) {
      stop?.();
      stop = undefined;
    } else {
      stop ??= start();
    }
  }
  page.addEventListener('visibilitychange', update);
  update();
  return () => {
    page.removeEventListener('visibilitychange', update);
    stop?.();
    stop = undefined;
  };
}

/** Spend a fixed amount of time in the foreground. A short interruption
 * pauses the current phase, without giving a stalled phase a fresh budget. */
export function afterVisible(
  page: Page,
  delay: number,
  expire: () => void,
  now: () => number = () => performance.now(),
) {
  let start: number | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let left = delay;

  function stop() {
    page.removeEventListener('visibilitychange', resume);
    clearTimeout(timer);
  }

  function resume() {
    clearTimeout(timer);
    const at = now();
    if (start !== null) left -= Math.max(0, at - start);
    start = page.hidden ? null : at;
    if (page.hidden) return;
    if (left <= 0) {
      stop();
      expire();
      return;
    }
    timer = setTimeout(resume, Math.ceil(left));
  }

  page.addEventListener('visibilitychange', resume);
  resume();
  return stop;
}
