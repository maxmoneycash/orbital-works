/** tsx scripts/world/registration-check.ts */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { registerOffline } from '../../src/offline';

const denied = () => { throw new DOMException('storage unavailable', 'SecurityError'); };
await registerOffline({ get serviceWorker(): never { return denied(); } });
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
} finally {
  mock.timers.reset();
}
console.log('ok   blocked storage, failed registration, first install and returning visitors');
