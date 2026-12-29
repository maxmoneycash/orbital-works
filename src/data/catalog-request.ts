/** Bound both headers and body. A disconnected transfer should yield to
 * local data immediately, even if the system socket hasn't timed out. */
export async function fetchCatalogText(
  url: string, refresh = false, signal?: AbortSignal, check?: (response: Response) => void,
) {
  signal?.throwIfAborted();
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 10000);
  signal?.addEventListener('abort', abort);
  globalThis.addEventListener?.('offline', abort);
  try {
    const resp = await fetch(url, { signal: controller.signal, cache: refresh ? 'no-cache' : 'default' });
    check?.(resp);
    // This endpoint never requests byte ranges. A 206 may end at a valid record boundary.
    if (!resp.ok || resp.status === 206) throw new Error('HTTP ' + resp.status);
    const text = await resp.text();
    controller.signal.throwIfAborted();
    return text;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    globalThis.removeEventListener?.('offline', abort);
  }
}
