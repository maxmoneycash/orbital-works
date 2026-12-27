/** Run with tsx scripts/world/tracker-texture-check.ts. No network or graphics driver. */
import assert from 'node:assert/strict';
import { mock } from 'node:test';
import { trackerTexture } from '../../src/scene/tracker-texture';

mock.timers.enable({ apis: ['setTimeout'] });
const requests = new Map<string, TestImage>();
class TestImage {
  onload?: () => void;
  onerror?: () => void;
  private path = '';
  set src(path: string) { this.path = path; requests.set(path, this); }
  removeAttribute(name: string) {
    assert.equal(name, 'src');
    requests.delete(this.path);
  }
}
const colors: string[] = [];
const ctx = {
  fillStyle: '', beginPath() {}, arc() {}, fill() { colors.push(this.fillStyle); },
  fillRect() { colors.push(this.fillStyle); },
};
Object.assign(globalThis, {
  Image: TestImage,
  document: { createElement: () => ({ getContext: () => ctx }) },
});

try {
  const quick = trackerTexture('fast', 'earth', 'unused');
  requests.get('fast')!.onload!();
  mock.timers.tick(2000);
  assert(!requests.has('unused'));
  assert.equal((await quick).image, requests.get('fast'));
  console.log('ok   no redundant download on a fast connection');

  const slow = trackerTexture('large', 'earth', 'small');
  mock.timers.tick(1500);
  requests.get('small')!.onload!();
  const map = await slow;
  assert.equal(map.image, requests.get('small'));
  const version = map.version;
  let freed = 0;
  map.addEventListener('dispose', () => freed++);
  requests.get('large')!.onload!();
  assert.equal(map.image, requests.get('large'));
  assert.equal(freed, 1);
  assert.equal(map.version, version + 1);
  console.log('ok   full texture replaces the small one and releases old storage');

  const raced = trackerTexture('primary', 'moon', 'backup');
  mock.timers.tick(1800);
  const stale = requests.get('backup')!.onload!;
  requests.get('primary')!.onload!();
  assert(!requests.has('backup'));
  stale();
  assert.equal((await raced).image, requests.get('primary'));
  console.log('ok   no downgrade when the full image wins');

  const sprite = trackerTexture('atlas', 'sprite', 'icon');
  requests.get('atlas')!.onerror!();
  requests.get('icon')!.onerror!();
  assert.equal((await sprite).image.width, 32);
  assert.equal(colors.at(-1), '#fff');
  console.log('ok   both missing sprite files still produce a visible marker');

  const stalled = trackerTexture('never', 'blank', 'alsoNever');
  mock.timers.tick(4000);
  const empty = await stalled;
  assert.equal(empty.image.height, 16);
  assert.equal(colors.length, 1);
  mock.timers.tick(45000);
  assert(!requests.has('never'));
  assert(!requests.has('alsoNever'));
  console.log('ok   unresponsive cloud layers become transparent and stop loading');
} finally {
  mock.timers.reset();
}
console.log('all good');
