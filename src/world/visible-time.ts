/** Spend a fixed amount of time in the foreground. A short interruption
 * pauses the current phase, without giving a stalled phase a fresh budget. */
export function afterVisible(
  page: EventTarget & { readonly hidden: boolean },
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
