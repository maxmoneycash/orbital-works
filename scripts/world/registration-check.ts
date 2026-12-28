/** tsx scripts/world/registration-check.ts */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { getEventListeners } from 'node:events';
import { registerOffline } from '../../src/offline';

const denied = () => { throw new DOMException('storage unavailable', 'SecurityError'); };
await registerOffline({ onLine: true, get serviceWorker(): never { return denied(); } });
await registerOffline({ serviceWorker: { get controller() { return denied(); } } } as Navigator);
await registerOffline({ serviceWorker: { controller: {}, register: denied } } as unknown as Navigator);
await registerOffline({ serviceWorker: { controller: {}, register: async () => denied() } } as unknown as Navigator);
let calls = 0;
const device = (controller: unknown) => ({ serviceWorker: {
  controller,
  register(path: string, options: RegistrationOptions) {
    assert.equal(path, '/sw.js');
    assert.equal(options.scope, '/');
    calls++;
  },
} } as unknown as Navigator);
mock.timers.enable({ apis: ['setTimeout'] });
try {
  await registerOffline(device({}));
  assert.equal(calls, 1);
  const pending = registerOffline(device(null));
  mock.timers.tick(29_999);
  await Promise.resolve();
  assert.equal(calls, 1);
  mock.timers.tick(1);
  await pending;
  assert.equal(calls, 2);
  const page = Object.assign(new EventTarget(), { hidden: true });
  Object.assign(globalThis, { document: page });
  const first = registerOffline(device(null));
  const returning = registerOffline(device({}));
  mock.timers.tick(30_000);
  await Promise.resolve();
  assert.equal(calls, 2, 'no installation or update in a hidden tab');
  page.hidden = false;
  page.dispatchEvent(new Event('visibilitychange'));
  await Promise.all([first, returning]);
  assert.equal(calls, 4);

  const window = new EventTarget();
  Object.assign(globalThis, { window });
  for (const lost of ['before', 'register', 'install']) {
    let attempts = 0;
    const pending = Object.assign(new EventTarget(), { state: 'installing' });
    const visitor = { onLine: lost !== 'before', serviceWorker: {
      controller: null,
      async register() {
        attempts++;
        assert(visitor.onLine && !page.hidden);
        if (lost === 'register' && attempts === 1) {
          visitor.onLine = false;
          throw new TypeError('Disconnected');
        }
        return { installing: lost === 'install' && attempts === 1 ? pending : null };
      },
    } };
    const result = registerOffline(visitor as unknown as Navigator);
    mock.timers.tick(30_000);
    await new Promise(resolve => setImmediate(resolve));
    if (lost === 'install') {
      visitor.onLine = false;
      pending.state = 'redundant';
      pending.dispatchEvent(new Event('statechange'));
      await new Promise(resolve => setImmediate(resolve));
    }
    const before = lost === 'before' ? 0 : 1;
    assert.equal(attempts, before);
    assert.equal(getEventListeners(pending, 'statechange').length, 0);
    assert.equal(getEventListeners(window, 'online').length, 1);
    page.hidden = true;
    visitor.onLine = true;
    window.dispatchEvent(new Event('online'));
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(attempts, before, 'wait for a visible tab after reconnecting');
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    await result;
    assert.equal(attempts, before + 1);
    assert.equal(getEventListeners(window, 'online').length, 0);
  }
} finally {
  mock.timers.reset();
}
console.log('ok   blocked storage, failed registration, reconnect during installation and returning visitors');
