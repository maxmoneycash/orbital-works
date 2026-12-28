import { whenVisible } from './world/visible-time';

/** Keep installation optional. Some embedded or private windows expose
 * serviceWorker but throw even when reading the property or its controller. */
export async function registerOffline(navigator: Pick<Navigator, 'serviceWorker'>) {
  try {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    // Leave the first flight a head start before installing the offline files.
    // A returning visitor can check for updates immediately.
    if (!worker.controller) await new Promise<void>(resolve => setTimeout(resolve, 30_000));
    if (globalThis.document?.hidden) await whenVisible(document);
    await worker.register('/sw.js', { scope: '/' });
  } catch {
    // The online app is usable without a service worker.
  }
}
