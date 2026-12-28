// Run with node --import tsx scripts/world/spacecraft-render-check.ts.
// Use Three's texture bookkeeping and PMREM generator without a GPU or browser.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WebGLTextures } from 'three/src/renderers/webgl/WebGLTextures.js';
import { WebGLProperties } from 'three/src/renderers/webgl/WebGLProperties.js';
import { makePreviewTextures, makeSpaceEnvironment, solarCellMap, foilNormalMap, hullDetailMaps } from '../../src/scene/spacecraft-render';
import { FLEET, PART_BY_ID, type Part } from '../../src/data/spacecraft';
import { customToPart, type Design, type Geom } from '../../src/data/design-parts';
import { decodeDesign, encodeDesign } from '../../src/data/design-share';
import { SpacecraftView } from '../../src/ui/shared/spacecraft-view';
import { spacecraftGesture } from '../../src/ui/shared/spacecraft-gesture';

const noop = () => {};
const canvas = new Proxy({
  createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }),
}, { get: (obj, key) => Reflect.get(obj, key) ?? noop });
Object.assign(globalThis, { document: { createElement: () => ({ getContext: () => canvas }) } });

function upload(maps: THREE.Texture[]) {
  const gl = new Proxy({ createTexture: () => ({}) }, {
    get: (obj, key) => Reflect.get(obj, key) ?? (/^[A-Z_0-9]+$/.test(String(key)) ? key : noop),
  });
  const props = new WebGLProperties();
  const info = { memory: { textures: 0 } };
  const args = [gl, { has: () => false }, gl, props, { maxTextureSize: 4096 },
    { convert: (v: number) => v }, info] as unknown as ConstructorParameters<typeof WebGLTextures>;
  const textures = new WebGLTextures(...args);
  maps.forEach((map, index) => textures.setTexture2D(map, index));
  assert.equal(info.memory.textures, maps.length);
  return { props, memory: info.memory };
}

const solar = solarCellMap(), foil = foilNormalMap(), { normal, roughness } = hullDetailMaps();
solar.repeat.set(2, 1);
const originals = [solar, normal, roughness, foil];
const tracker = upload(originals);

function rebuild(textures: ReturnType<typeof makePreviewTextures>) {
  const panel = new THREE.MeshStandardMaterial({ map: solar, normalMap: normal, roughnessMap: roughness });
  const gold = new THREE.MeshStandardMaterial({ normalMap: foil });
  const model = new THREE.Group();
  model.add(new THREE.Mesh(undefined, [panel, gold]), new THREE.Mesh(undefined, panel));
  textures.apply(model);
  const maps = [panel.map!, panel.normalMap!, panel.roughnessMap!, gold.normalMap!];
  maps.forEach((map, i) => {
    assert.notEqual(map, originals[i]);
    assert.equal(map.source, originals[i].source);
    assert.ok(map.repeat.equals(originals[i].repeat));
    assert.equal(map.colorSpace, originals[i].colorSpace);
  });
  panel.dispose();
  gold.dispose();
  return maps;
}

// Each preview has a distinct renderer. The main tracker stays live throughout.
for (let i = 0; i < 12; i++) {
  const textures = makePreviewTextures();
  const maps = rebuild(textures);
  const preview = upload(maps);
  rebuild(textures).forEach((map, i) => assert.equal(map, maps[i]));
  let disposals = 0;
  maps.forEach(map => map.addEventListener('dispose', () => disposals++));
  textures.dispose();
  textures.dispose();
  assert.equal(disposals, maps.length);
  assert.equal(preview.memory.textures, 0);
  assert.ok(maps.every(map => !preview.props.has(map)));
  preview.props.dispose();
  assert.equal(tracker.memory.textures, 4);
  assert.ok(originals.every(map => tracker.props.has(map)));
}
originals.forEach(map => map.dispose());
assert.equal(tracker.memory.textures, 0);

// A PMREM output stays alive until its public texture is released. Three's
// temporary ping-pong target is distinct and dies when generation finishes.
const released = new Map<THREE.WebGLRenderTarget, number>();
const renderer = {
  xr: { enabled: false }, getClearColor: noop, compile: noop, render: noop,
  getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
  setRenderTarget(target: THREE.WebGLRenderTarget | null) {
    if (!target || released.has(target)) return;
    released.set(target, 0);
    target.addEventListener('dispose', () => released.set(target, released.get(target)! + 1));
  },
};
const environment = makeSpaceEnvironment(renderer as unknown as THREE.WebGLRenderer);
const output = [...released.keys()].find(target => target.texture === environment);
assert.ok(output);
assert.equal(released.get(output), 0);
environment.dispose();
environment.dispose();
assert.ok([...released.values()].every(count => count === 1));
console.log('Spacecraft texture isolation, repeated preview disposal and environment target cleanup passed.');

// Fit the actual hardware after each transform. A fixed multiplier of the
// deployed width clipped even the assembled single-wing vehicles during a turn.
const view = new SpacecraftView();
const { camera, model } = view;
const point = new THREE.Vector3(), projection = new THREE.Matrix4();
for (const craft of FLEET) {
  view.build(craft.parts.map(id => PART_BY_ID[id]));
  for (const [aspect, phi, exploded, deployed] of [
    [360 / 240, 1.12, 0, 1], [360 / 240, 1.12, 1, 1],
    [292 / 260, 0.12, 0.5, 0.4], [264 / 106, 3, 1, 0],
  ]) {
    camera.aspect = aspect;
    camera.updateProjectionMatrix();
    let distance = 0;
    for (let i = 0; i < 12; i++) {
      view.pose({ theta: i * Math.PI / 6, phi, exploded, deployed, zoom: 1 });
      camera.updateMatrixWorld();
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      const d = camera.position.distanceTo(view.center);
      if (i) assert.ok(Math.abs(distance - d) < 1e-8, 'rotation alone must not change zoom');
      distance = d;
      for (const group of model.children) {
        const { min, max } = new THREE.Box3().setFromObject(group);
        for (const x of [min.x, max.x]) for (const y of [min.y, max.y]) for (const z of [min.z, max.z]) {
          point.set(x, y, z).applyMatrix4(projection);
          assert.ok(Math.max(Math.abs(point.x), Math.abs(point.y)) < 0.92 && Math.abs(point.z) < 1,
            `${craft.name} clipped ${group.userData.partId} at ${exploded} explosion, ${deployed} deployment`);
        }
      }
    }
  }
}

// A tiny bus has decorative outlines. Even a corner of the viewport was
// previously considered a hit, because lines have a one-metre world tolerance.
view.build([PART_BY_ID['bus-cubesat']]);
camera.aspect = 1.5;
camera.updateProjectionMatrix();
view.pose({ theta: 0, phi: 1.12, exploded: 0, deployed: 1, zoom: 1 });
camera.updateMatrixWorld();
model.updateMatrixWorld();
assert.equal(view.pick(0, 0), 'bus-cubesat');
assert.equal(view.pick(0.98, 0.98), null);
view.clear();
assert.equal(view.pick(0, 0), null);
console.log(`All ${FLEET.length} spacecraft stayed in frame, with accurate CubeSat picks.`);

const shapes: Geom[] = [
  { kind: 'plate', w: 24, d: 12, t: 0.26 }, { kind: 'boom', len: 45 },
  { kind: 'radiator', w: 24 }, { kind: 'wing', sides: 8, panels: 6, len: 8 },
];
const fixture: Design = {
  name: 'Large assembly', operator: 'Local', missionClass: 'Imaging', altKm: 400, incDeg: 54,
  blurb: '', rationale: '', libraryParts: [],
  customParts: shapes.map(geom => ({
    id: geom.kind, name: geom.kind, cat: 'STRUCTURE', slot: 'core', dir: 'none',
    mass: 10, power: 0, note: '', spec: '', geom,
  })),
};
const shared = await decodeDesign(await encodeDesign(fixture));
assert.ok(shared);
const parts = shared.customParts.map(c => customToPart(c) as unknown as Part);
const original = structuredClone(parts);
view.build(parts);
view.pose({ theta: 0, phi: 1.12, exploded: 0, deployed: 1, zoom: 1 });
for (const [i, group] of model.children.entries()) {
  const size = new THREE.Box3().setFromObject(group).getSize(new THREE.Vector3());
  assert.ok(size.x >= [24, 45, 24, 40][i] - 0.01, `preserve ${parts[i].name} span`);
  assert.ok(group.children.length < 200, `bound detail on ${parts[i].name}`);
}
assert.deepEqual(parts, original);
assert.deepEqual(shared, fixture);
view.clear();
console.log('Large shared structures kept their dimensions and original data with bounded surface detail.');

const page = new EventTarget();
const doc = Object.assign(new EventTarget(), { hidden: false });
Object.assign(globalThis, { window: page, document: doc });
let captured: number | undefined;
const target = Object.assign(new EventTarget(), {
  setPointerCapture(id: number) { if (id === 3) throw new Error('already released'); captured = id; },
  hasPointerCapture: (id: number) => id === captured,
  releasePointerCapture() { captured = undefined; },
});
const events = new AbortController();
let taps = 0, turns = 0;
spacecraftGesture(target as unknown as HTMLCanvasElement, events.signal, {
  tap() { taps++; }, turn() { turns++; }, hover() {},
});
function touch(type: string, x = 120, y = 60, id = 1) {
  target.dispatchEvent(Object.assign(new Event(type), {
    pointerType: 'touch', pointerId: id, isPrimary: id !== 2, button: 0, clientX: x, clientY: y,
  }));
  if (type === 'pointerup' && id === captured) captured = undefined;
}
for (const interrupt of [
  () => touch('pointerdown', 140, 50, 2), () => touch('pointercancel'), () => touch('lostpointercapture'),
  () => page.dispatchEvent(Object.assign(new Event('pointerdown'), { pointerId: 2 })),
  () => page.dispatchEvent(new Event('resize')), () => page.dispatchEvent(new Event('blur')),
  () => page.dispatchEvent(new Event('pagehide')),
  () => { doc.hidden = true; doc.dispatchEvent(new Event('visibilitychange')); doc.hidden = false; },
  () => touch('pointermove', 123, 86), // vertical pan belongs to the sheet
]) {
  touch('pointerdown');
  interrupt();
  assert.equal(captured, undefined);
  touch('pointerup');
}
touch('pointerdown', 120, 60, 3);
touch('pointerup', 120, 60, 3);
touch('pointerdown');
touch('pointerup', 200);
touch('pointerdown');
touch('pointermove', 150);
touch('pointerup');
assert.equal(turns, 1);
assert.equal(taps, 0);
touch('pointerdown');
touch('pointerup', 123, 63);
touch('pointerdown');
events.abort();
assert.equal(captured, undefined);
touch('pointerup');
assert.equal(taps, 1);
console.log('Preview taps, horizontal turns, vertical pans and interrupted gestures passed.');
