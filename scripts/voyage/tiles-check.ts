/** The real terrain scheduler with synthetic distances and image delivery.
 * Run with npx tsx scripts/voyage/tiles-check.ts. No GPU or network needed. */
import assert from 'node:assert/strict';
import { setImmediate as turn } from 'node:timers/promises';
import * as THREE from 'three';
import { WebGLAttributes } from 'three/src/renderers/webgl/WebGLAttributes.js';
import { Endless } from '../../src/voyage/endless';
import { Ground } from '../../src/voyage/ground';
import { Voyage } from '../../src/voyage/engine';
import { Sheets } from '../../src/voyage/sheets';
import type { PlaceData } from '../../src/voyage/load';

// The camera trails above the ship. A prediction relative to that camera
// cannot inherit the extra downward offset of the ship.
const vector = () => new THREE.Vector3();
const camera = new THREE.PerspectiveCamera();
const scene = {
  stage: 'fly', speed: 0.3, cam: camera, pos: new THREE.Vector3(0.25, 0, -0.18),
  sight: { ship: vector(), from: vector() }, soon: vector(), eye: vector(),
  dir: () => new THREE.Vector3(1, 0, 0), apart: vector,
  endless: {}, free: 1, laid: 1, sheets: { look() {} },
};
Voyage.prototype['survey'].call(scene as unknown as Voyage, 1 / 30);
assert.deepEqual(scene.sight.ship.toArray(), [0.25, 0, -0.18]);
assert.deepEqual(scene.soon.toArray(), [0.25 + 0.3 * 1.6, 0, 0]);
console.log('ok   camera position predicts terrain demand independently of ship offset');

let delayMedium = false, closed = 0, decoded = 0;
const waiting: (() => void)[] = [];
class Picture {
  src = '';
  get sharp() { return this.src.includes('/hd/'); }
  async decode() {
    if (delayMedium && !this.sharp) await new Promise<void>(done => waiting.push(done));
  }
}
Object.assign(globalThis, {
  Image: Picture,
  createImageBitmap: async (p: Picture) => {
    decoded++;
    const size = p.sharp ? 1024 : 512;
    return { width: size, height: size, close: () => closed++ };
  },
});

function terrain(lite: boolean, cols = 8, rows = 5) {
  const nx = cols * 2, ny = rows * 2, n = (nx + 1) * (ny + 1);
  const picture = new THREE.Texture();
  const data = {
    id: 'test', aspect: cols / rows, grid: [cols, rows],
    relief: { nx, ny, deep: new Float32Array(n), edge: new Float32Array(n).fill(1) }, picture,
  } as PlaceData;
  const ground = new Ground(data, {}, lite);
  const live = new Set<THREE.Texture>();
  const stats = { uploads: 0, peakHD: 0 };
  const renderer = {
    initTexture(t: THREE.Texture) {
      live.add(t);
      stats.uploads++;
      stats.peakHD = Math.max(stats.peakHD, [...live].filter(t => t.image.width === 1024).length);
      t.addEventListener('dispose', () => live.delete(t));
      t.onUpdate();
    },
  } as THREE.WebGLRenderer;
  const tiles = ground.pieces;
  // Set the projected demand to four times the medium image's resolution
  // in the focus area and half of it elsewhere. Keep every tile in view.
  async function draw(frames: number, first = 0, count = 0) {
    for (let frame = 0; frame < frames; frame++) {
      ground.update(1 / 60, renderer, camera, rows * 252, null, tile => {
        const i = tiles.indexOf(tile);
        return { seen: true, d: tile.r * 0.8 + (i >= first && i < first + count ? 0.25 : 2) };
      });
      await turn();
    }
  }
  function leave() {
    ground.dispose();
    picture.dispose();
    assert.equal(live.size, 0);
    assert.equal(decoded, closed);
  }
  return { ground, data, draw, leave, tiles, stats };
}

// Fly across the sheets, through a turn and out the other side. Each group
// of distant copies gets one upload covering just what this camera sees.
for (const lite of [true, false]) {
  const { data, ground, leave } = terrain(lite);
  data.free = {
    px: 2.6, py: 1.8, ox: 1.3, turn: [1, 0], w: 2, h: 2, span: 1,
    flat: new Float32Array(4), over: new Uint8Array(16).fill(255), gain: new Uint8Array(16).fill(128),
  };
  const sheets = new Sheets(data, new Endless(data.aspect, data.relief, data.free), ground, {}, lite);
  const cam = new THREE.PerspectiveCamera(64, lite ? 390 / 844 : 1440 / 900, 0.0015, 60);
  const sight = { free: 1, from: vector(), ship: vector(), hole: 0 };
  let calls = 0, bytes = 0, updates = 0, instances = 0;
  const allocated = new Set<THREE.BufferGeometry>();
  const buffers = new WebGLAttributes({
    createBuffer: () => ({}), bindBuffer() {}, bufferData() {},
    bufferSubData(_: number, offset: number, source: Float32Array, start = 0, count = source.length) {
      assert.equal(offset, 0);
      assert.equal(start, 0);
      calls++;
      bytes += count * source.BYTES_PER_ELEMENT;
    },
  } as unknown as WebGL2RenderingContext);
  for (let i = 0; i < 60; i++) {
    cam.position.set(i / 15, 0.2, 1 - i / 30);
    cam.lookAt(cam.position.x + Math.cos(i / 10), 1, cam.position.z + Math.sin(i / 10));
    cam.updateMatrixWorld();
    const slots = sheets.look(cam.position, cam, 1 / 30);
    let layer = 0;
    sheets.draw({
      clearDepth() {},
      render(scene: THREE.Scene) {
        const slot = slots[layer++];
        for (const mesh of scene.children as THREE.Mesh<THREE.InstancedBufferGeometry>[]) {
          const g = mesh.geometry, { iAt: at, iHow: how } = g.attributes;
          if (!mesh.visible || !at) continue;
          const copies = slot.copies.filter(c => !c.near && c.kind === mesh.renderOrder);
          assert.equal(g.instanceCount, copies.length);
          copies.forEach((c, j) => {
            assert.deepEqual([at.getX(j), at.getY(j), at.getZ(j), at.getW(j)], [...c.o.toArray().map(Math.fround), c.t]);
            assert.deepEqual([how.getX(j), how.getY(j)], [c.kind, Number(c.home)]);
          });
          if (allocated.has(g)) { updates++; instances += g.instanceCount; }
          allocated.add(g);
          buffers.update(at, 0);
          buffers.update(how, 0);
        }
      },
    } as unknown as THREE.WebGLRenderer, cam, sight, lite ? 844 : 900);
  }
  console.log(lite ? 'phone' : 'desktop', 'sheet updates, bytes:', calls, bytes);
  assert(updates && instances);
  assert.equal(calls, updates);
  assert.equal(bytes, instances * 6 * Float32Array.BYTES_PER_ELEMENT);
  sheets.dispose();
  leave();
}

// Back out while one tile is fading in, five await upload and the rest
// could still be requested as the camera pulls away.
for (const lite of [true, false]) {
  const view = terrain(lite);
  const sky: Voyage = Object.assign(Object.create(Voyage.prototype), {
    stage: 'picture', data: {}, ground: view.ground,
  });
  await view.draw(2, 0, 12);
  const first = view.tiles.find(q => q.full);
  assert(first && first.mesh.material.uniforms.uFull.value < 1);
  const before = decoded;
  await sky.fold();
  await view.draw(75, 12, 12);
  assert.equal(decoded, before, 'no new tiles during departure');
  assert.equal(view.stats.uploads, 1, 'drop queued uploads before the next frame');
  assert.equal(first.mesh.material.uniforms.uFull.value, 1, 'finish the visible crossfade');
  view.leave();
}
console.log('ok   Back out keeps the picture on screen without streaming new detail');

// Each frame and each near copy asks for the ground and all its close-ups.
// Repeated selections should add each detail exactly once.
{
  const view = terrain(true);
  const lists = new Set();
  for (const id of ['one', 'two', 'three', 'one', 'three', 'two']) {
    view.ground.bring(id, 0.5, 0.5, 0.1);
    for (let i = 0; i < 12; i++) {
      await view.draw(1);
      lists.add(view.ground.pieces);
    }
  }
  const pieces = view.ground.pieces;
  assert.equal(pieces.length, 43);
  assert(pieces.slice(40).every(q => q.soft && q.full));
  assert.equal(lists.size, 1, 'reuse the list across frames, turns and close-ups');
  view.leave();
}
console.log('ok   terrain and close-ups share a stable drawing list');

// A rapid turn can queue six uploads before the next visibility update.
const phone = terrain(true);
await phone.draw(72);
assert(phone.tiles.every(q => q.half && !q.full));
for (const start of [0, 12, 24, 0, 24, 12]) {
  await phone.draw(48, start, 12);
  assert(phone.tiles.slice(start, start + 12).every(q => q.full && q.mesh.material.uniforms.uFull.value === 1));
  assert(phone.tiles.every(q => q.half), 'retain a fallback for visible tiles on a larger grid');
}
assert.equal(phone.stats.peakHD, 16);
phone.leave();
console.log('ok   fast turns keep all 12 sharp tiles and stay within 16 high-resolution uploads in memory');

// An entire 40-square picture fits the desktop cache. The medium image
// must survive the crossfade, then release its texture and sampler.
const desktop = terrain(false);
await desktop.draw(72);
await desktop.draw(12, 0, 40);
assert(desktop.tiles.some(q => q.full && q.half && q.mesh.material.uniforms.uFull.value < 1));
await desktop.draw(72, 0, 40);
assert(desktop.tiles.every(q => q.full && !q.half && q.mesh.material.uniforms.uHalf.value === 0));
assert.equal(desktop.stats.peakHD, 40);
desktop.leave();
console.log('ok   full-grid crossfade releases 40 redundant medium textures');

// A slow preview can arrive after a faster full-size request has finished.
const outOfOrder = terrain(false, 1, 1);
delayMedium = true;
await outOfOrder.draw(6);
assert.equal(waiting.length, 1);
await outOfOrder.draw(36, 0, 1);
assert(outOfOrder.tiles[0].full);
waiting.pop()!();
await turn();
await outOfOrder.draw(12, 0, 1);
assert.equal(outOfOrder.stats.uploads, 1);
outOfOrder.leave();
console.log('ok   stale previews are closed before GPU upload');
