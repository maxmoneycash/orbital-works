import { afterVisible, whenVisible } from './world/visible-time';

// Registration resolves before precaching finishes, including on an update
// where the previous worker is still active.
function installed(pending: ServiceWorker) {
  return new Promise<boolean>(resolve => {
    const changed = () => {
      if (pending.state === 'installing') return;
      pending.removeEventListener('statechange', changed);
      resolve(pending.state !== 'redundant');
    };
    pending.addEventListener('statechange', changed);
    changed();
  });
}

/** Keep installation optional. Some embedded or private windows expose
 * serviceWorker but throw even when reading the property or its controller. */
export async function registerOffline(navigator: Pick<Navigator, 'serviceWorker' | 'onLine'>) {
  try {
    const worker = navigator.serviceWorker;
    if (!worker) return;
    // A background tab hasn't started its first flight yet.
    if (!worker.controller) await new Promise<void>(resolve => afterVisible(document, 30_000, resolve));

    const offline = () => navigator.onLine === false;
    let registration: ServiceWorkerRegistration | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      // A brief reconnect while hidden shouldn't use up the one retry.
      while (document.hidden || offline()) {
        if (document.hidden) await whenVisible(document);
        else await new Promise<void>(resolve => window.addEventListener('online', () => resolve(), { once: true }));
      }
      // The connection may already be back by the time installation fails.
      let interrupted = false;
      const lost = () => { interrupted = true; };
      window.addEventListener('offline', lost);
      try {
        if (registration?.active) {
          // Registering the same URL can just return the existing worker.
          if (!registration.waiting && registration.installing?.state !== 'installing') await registration.update();
          return;
        }
        registration = await worker.register('/sw.js', { scope: '/' });
        if (!registration?.installing || await installed(registration.installing)) return;
      } catch {
        // Retry a failed registration only after a disconnect.
      } finally {
        window.removeEventListener('offline', lost);
      }
      if (!interrupted && !offline()) return;
    }
  } catch {
    // The online app is usable without a service worker.
  }
}
