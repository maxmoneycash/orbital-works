/** A browser may suspend a download while its tab is hidden. Give each
 * visible attempt a full window to make progress, including after a resume.
 * stop() claims the result once, so an old request cannot replace a retry. */
export function loadDeadline(page: EventTarget & { readonly hidden: boolean }, expire: () => void, ms = 15_000) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let active = true;
  function stop() {
    if (!active) return false;
    active = false;
    clearTimeout(timer);
    page.removeEventListener('visibilitychange', reset);
    return true;
  }
  function fail() { if (stop()) expire(); }
  function reset() {
    if (!active) return;
    clearTimeout(timer);
    if (!page.hidden) timer = setTimeout(fail, ms);
  }
  page.addEventListener('visibilitychange', reset);
  reset();
  return { reset, stop, fail };
}
