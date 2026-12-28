import { whenVisible } from './world/visible-time';

/** Keep installation optional. Some embedded or private windows expose
 * serviceWorker but throw even when reading the property or its controller. */
export async function registerOffline(navigator: Pick<Navigator, 'serviceWorker' | 'onLine'>) {
  try {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    // Leave the first flight a head start before installing the offline files.
    // A returning visitor can check for updates immediately.
    if (!worker.controller) await new Promise<void>(resolve => setTimeout(resolve, 30_000));
    const install = async () => {
      if (globalThis.document?.hidden) await whenVisible(document);
      if (navigator.onLine === false) return false;
      const registration = await worker.register('/sw.js', { scope: '/' });
      // Registration can resolve before the first precache download finishes.
      const pending = registration?.installing;
      if (!pending || registration.active) return true;
      return new Promise<boolean>(resolve => {
        const changed = () => {
          if (pending.state === 'installing') return;
          pending.removeEventListener('statechange', changed);
          resolve(pending.state !== 'redundant');
        };
        pending.addEventListener('statechange', changed);
        changed();
      });
    };
    // A connection lost during the initial delay or installation shouldn't
    // require a reload. Try once on reconnect, still respecting hidden tabs.
    if (!await install().catch(() => false) && navigator.onLine === false) {
      await new Promise<void>(resolve => window.addEventListener('online', () => resolve(), { once: true }));
      await install();
    }
  } catch {
    // The online app is usable without a service worker.
  }
}
