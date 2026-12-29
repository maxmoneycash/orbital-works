/** tsx scripts/world/registration-check.ts */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { getEventListeners } from 'node:events';
import { registerOffline } from '../../src/offline';

const window = new EventTarget();
const page = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { window, document: page });
const flush = () => new Promise(resolve => setImmediate(resolve));
function hide(hidden: boolean) {
  page.hidden = hidden;
  page.dispatchEvent(new Event('visibilitychange'));
}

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
mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 0 });
mock.method(performance, 'now', () => Date.now());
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
  hide(true);
  const first = registerOffline(device(null));
  const returning = registerOffline(device({}));
  mock.timers.tick(60_000);
  await flush();
  assert.equal(calls, 2, 'no installation or update in a hidden tab');
  hide(false);
  await returning;
  assert.equal(calls, 3, 'only a returning visitor checks as soon as the tab opens');
  mock.timers.tick(1_000);
  hide(true);
  mock.timers.tick(60_000);
  hide(false);
  mock.timers.tick(28_999);
  await flush();
  assert.equal(calls, 3, 'give the flight its full head start even across interruptions');
  mock.timers.tick(1);
  await first;
  assert.equal(calls, 4);

  async function interrupt(lost: string, quick: boolean) {
    const attempts: string[] = [];
    const pending = Object.assign(new EventTarget(), { state: 'installing' });
    const active = lost === 'update' ? {} : null;
    function connect(online: boolean) {
      visitor.onLine = online;
      window.dispatchEvent(new Event(online ? 'online' : 'offline'));
    }
    function disconnect() {
      connect(false);
      if (quick) connect(true);
    }
    const visitor = { onLine: lost !== 'before', serviceWorker: {
      controller: active,
      async register() {
        attempts.push(visitor.onLine && !page.hidden ? 'register' : 'unexpected');
        // Lose the slower connection twice to exercise the retry limit.
        if (lost === 'register' && (attempts.length === 1 || !quick)) {
          disconnect();
          throw new TypeError('Disconnected');
        }
        return {
          active, installing: lost !== 'before' && attempts.length === 1 ? pending : null,
          async update() { attempts.push(visitor.onLine && !page.hidden ? 'update' : 'unexpected'); },
        };
      },
    } };
    const result = registerOffline(visitor as unknown as Navigator);
    mock.timers.tick(30_000);
    await flush();
    if (lost === 'install' || lost === 'update') {
      disconnect();
      pending.state = 'redundant';
      pending.dispatchEvent(new Event('statechange'));
      await flush();
    }
    const before = lost === 'before' ? [] : ['register'];
    if (!quick) {
      assert.deepEqual(attempts, before);
      assert.equal(getEventListeners(window, 'online').length, 1);
      hide(true);
      connect(true);
      await flush();
      assert.deepEqual(attempts, before, 'wait for a visible tab after reconnecting');
      connect(false);
      hide(false);
      await flush();
      assert.deepEqual(attempts, before, 'still offline when the tab becomes visible');
      connect(true);
    }
    await result;
    assert.deepEqual(attempts, [...before, active ? 'update' : 'register'], lost);
    assert.equal(getEventListeners(pending, 'statechange').length, 0);
    assert.equal(getEventListeners(window, 'online').length, 0);
    assert.equal(getEventListeners(window, 'offline').length, 0);
    assert.equal(getEventListeners(page, 'visibilitychange').length, 0);
  }
  await interrupt('before', false);
  for (const phase of ['register', 'install', 'update']) {
    await interrupt(phase, false);
    await interrupt(phase, true);
  }

  for (const state of ['installed', 'redundant']) {
    let attempts = 0;
    const pending = Object.assign(new EventTarget(), { state: 'installing' });
    const done = registerOffline({ onLine: true, serviceWorker: {
      controller: null,
      async register() { attempts++; return { installing: pending }; },
    } } as unknown as Navigator);
    mock.timers.tick(30_000);
    await flush();
    if (state === 'installed') {
      window.dispatchEvent(new Event('offline'));
      window.dispatchEvent(new Event('online'));
    }
    pending.state = state;
    pending.dispatchEvent(new Event('statechange'));
    await done;
    assert.equal(attempts, 1, 'no retry on success or failure unrelated to connection loss');
  }
} finally {
  mock.restoreAll();
  mock.timers.reset();
}
console.log('ok   blocked storage, visible first flight, interrupted registration, installation and update');
