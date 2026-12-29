// Real tracker frames, with the bundled ephemeris and a controllable model load.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export * as THREE from 'three';
    export * as model from './src/roman/model';
    export { DeepSpaceLayer, TRACKER_VIEW } from './src/scene/deep-space';
    export { uiStore } from './src/stores/ui.svelte';
  ` },
  write: false, bundle: true, format: 'cjs', external: ['../roman/model'], define: { 'import.meta.env.BASE_URL': '"/"' },
});
const same = v => v;
const noop = () => {};
const pixels = (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) });
const ctx = new Proxy({
  createRadialGradient: () => ({ addColorStop: noop }), createImageData: pixels,
  getImageData: (x, y, w, h) => pixels(w, h),
}, { get: (o, key) => o[key] ?? noop });
const element = () => ({
  style: {}, firstElementChild: {}, lastElementChild: {}, getContext: () => ctx,
  prepend() {}, append() {}, addEventListener() {}, remove() {},
});
const settle = () => new Promise(done => setImmediate(done));
// Use the shipped part list and materials, with a box in place of each
// compressed primitive. Exercise the actual loading and scene graph code.
const bytes = readFileSync('public/models/roman.glb');
const gltf = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
function fixtureModel(T) {
  const root = new T.Group(), box = new T.BoxGeometry(), byPart = new Map();
  const meshes = gltf.nodes.filter(n => n.mesh != null).map(n => {
    const name = gltf.materials[gltf.meshes[n.mesh].primitives[0].material].name;
    const mesh = new T.Mesh(box, new T.MeshStandardMaterial({ name }));
    if (n.translation) mesh.position.fromArray(n.translation);
    mesh.userData = { ...n.extras, basePosition: mesh.position.clone() };
    byPart.set(n.extras?.part, mesh);
    root.add(mesh);
    return mesh;
  });
  return {
    root, meshes, byPart, bySubsystem: new Map(), deployables: [],
    detectors: meshes.filter(m => m.material.name === 'Detector'),
    sky: { gain: {}, map: { value: null }, vp: { value: new T.Matrix4() } },
  };
}
for (const direct of [false, true]) {
  const [w, h] = direct ? [1366, 768] : [390, 844];
  let requests = 0;
  const loader = {};
  const page = {
    require(id) { assert.equal(id, '../roman/model'); return loader; },
    setTimeout: noop,
    module: {}, performance, devicePixelRatio: 2, window: { innerWidth: w, innerHeight: h },
    URLSearchParams, location: { pathname: direct ? '/roman' : '/earth', search: '' },
    document: { createElement: element, createElementNS: element },
    $state: Object.assign(same, { raw: same }), $derived: { by: fn => fn() },
    AbortSignal,
    async fetch(url, { signal }) {
      assert(url.startsWith('/data/deep-space.json'));
      assert(signal instanceof AbortSignal);
      if (direct && ++requests === 1) return Response.json({ bodies: {} });
      return new Response(readFileSync('public/data/deep-space.json'));
    },
  };
  runInNewContext(outputFiles[0].text, page);
  const { DeepSpaceLayer, THREE, TRACKER_VIEW, uiStore } = page.module.exports;
  Object.assign(loader, page.module.exports.model);
  const camera = new THREE.PerspectiveCamera();
  camera.position.z = 8;
  const twins = [], targets = new Set();
  let renders = 0;
  const layer = new DeepSpaceLayer(camera, element(), {
    shadowMap: {}, xr: { enabled: false }, getClearColor: noop, compile: noop, render() { renders++; },
    getContext: () => ({ isContextLost: () => false }),
    getRenderTarget: () => null, getActiveCubeFace: () => 0, getActiveMipmapLevel: () => 0,
    setRenderTarget(target) {
      if (!target || targets.has(target)) return;
      targets.add(target);
      target.addEventListener('dispose', () => targets.delete(target));
    },
    async compileAsync(holder) { holder.traverse(o => { if (o.userData.xray) twins.push(o); }); },
  });
  // Sample on a published timestamp, so the drawn path ends at Roman exactly.
  const draw = view => layer.update(Date.UTC(2026, 11, 28, 13), 0, 1 / 60, w, h, view);
  const close = { ...TRACKER_VIEW, marks: false };
  const marker = layer.markers.get('roman');
  const shadow = layer.orbit.sunLight.shadow;
  assert(!shadow.autoUpdate && !shadow.needsUpdate, 'no Roman shadow target on construction');
  const loads = [];
  let preparations = 0;
  layer.onLoadModel = () => { preparations++; };
  loader.loadRomanModel = async () => {
    assert.equal(preparations, loads.length + 1, 'preparation starts alongside the model');
    const job = Promise.withResolvers();
    loads.push(job);
    await job.promise;
    return fixtureModel(THREE);
  };

  if (direct) {
    await assert.rejects(layer.load(), /trajectory/);
    draw();
    assert.equal(layer.roman, null, 'no partial path on a failed first visit');
  }
  const path = layer.load();
  if (direct) {
    layer.loadModel();
    assert.equal(loads.length, 1, 'Roman intent starts before the trajectory arrives');
  }
  await path;
  if (direct) assert.equal(requests, 2, 'an explicit retry replaces an incomplete path');
  draw();
  layer.quiet = true; // A regular Command mission silences Roman's downlink label.
  draw();
  layer.quiet = false;
  assert(layer.roman.distKm > 1e6 && layer.roman.speedKmS > 0);
  assert(layer.trackHead(1).distanceTo(layer.roman.draw) < 1e-6);
  assert(marker.visible && marker.position.equals(layer.roman.draw));
  assert.equal(loads.length, direct ? 1 : 0, 'tracking Roman from Earth needs only its trajectory');
  assert.equal(preparations, loads.length, 'no extra shading on Earth');
  assert.equal(uiStore.romanModel, direct ? 'loading' : 'idle');
  assert(!shadow.autoUpdate && !shadow.needsUpdate);
  // A station in range draws the dashed link even from ordinary Earth.
  // Follow one full turn, including handoffs and a hidden interval.
  const beam = layer.beam, attributes = new Set();
  let linked = 0;
  for (let i = 0; i < 120; i++) {
    const hidden = i >= 50 && i < 55;
    layer.update(Date.UTC(2026, 11, 28, 13), i * Math.PI / 60, 1 / 60, w, h,
      hidden ? { ...TRACKER_VIEW, beam: 0 } : TRACKER_VIEW);
    assert.equal(beam.visible, !hidden && !!layer.roman.contact);
    if (!beam.visible) continue;
    linked++;
    const { instanceStart: start, instanceEnd: end, instanceDistanceEnd: distance } = beam.geometry.attributes;
    attributes.add(start.data);
    attributes.add(distance.data);
    const from = layer.roman.draw, to = layer.labels.get('beam').at;
    let squared = 0;
    for (const axis of ['X', 'Y', 'Z']) {
      const a = start['get' + axis](0), b = end['get' + axis](0);
      assert.equal(a, Math.fround(from[axis.toLowerCase()]));
      assert.equal(b, Math.fround(to[axis.toLowerCase()]));
      squared += (a - b) ** 2;
    }
    assert.equal(distance.getX(0), Math.fround(Math.sqrt(squared)));
  }
  console.log('Roman downlink frames:', linked, 'distinct instance buffers:', attributes.size);
  assert(linked > 60 && attributes.size <= 2);
  draw();
  layer.setLive('#22aa22');

  camera.position.copy(layer.roman.draw);
  camera.position.z += 1;
  draw(close);
  assert.equal(loads.length, 1, 'free approach starts a load if none is underway');
  layer.loadModel();
  draw(close);
  assert.equal(loads.length, 1);
  assert(marker.visible && layer.pulse.visible && !layer.markers.get('jwst').visible);
  assert(!layer.orbit.holder.visible && !shadow.autoUpdate);
  if (!direct) {
    loads[0].reject(new Error('fixture offline'));
    await settle();
    draw(close);
    layer.loadModel();
    assert.equal(uiStore.romanModel, 'failed');
    assert.equal(loads.length, 1, 'no retry on every frame');
    assert(marker.visible);
    layer.loadModel(true);
    layer.loadModel(true);
    assert.equal(loads.length, 2, 'one explicit retry');
    assert.equal(uiStore.romanModel, 'loading');
  } else camera.position.set(0, 0, 8); // Interrupted trip, still loading.
  loads.at(-1).resolve();
  await settle();
  draw();
  assert.equal(uiStore.romanModel, 'ready');
  assert.equal(layer.orbit.light.cgiTrail.color.getHex(), 0x22aa22, 'late model picks up the active theme');
  if (direct) {
    assert(marker.visible && !layer.orbit.holder.visible);
    camera.position.copy(layer.roman.draw);
    camera.position.z += 1;
    draw();
  }
  assert(!marker.visible && !layer.pulse.visible && layer.orbit.holder.visible);
  assert(shadow.autoUpdate);
  const { model, exposure } = layer.orbit;
  const submitted = () => twins.filter(o => o.visible && o.material.visible).length;
  const idleTwins = submitted();
  assert(twins.length > 100, 'compile includes the X-ray variant');
  const detectorBytes = exposure ? exposure.rate.byteLength + exposure.acc.byteLength + exposure.mask.byteLength +
    exposure.tileOf.byteLength + exposure.img.data.byteLength : 0;
  let updates = 0;
  for (const mesh of model.meshes) {
    const update = mesh.updateMatrixWorld;
    mesh.updateMatrixWorld = function (force) { updates++; update.call(this, force); };
  }
  camera.position.set(0, 0, 8);
  for (let i = 0; i < 60; i++) { draw(); layer.group.updateMatrixWorld(); }
  console.log('Hidden primitive matrix updates over 60 frames:', updates, 'of', model.meshes.length,
    'parts. Idle X-ray meshes:', idleTwins, 'of', twins.length, 'detector bytes:', detectorBytes);
  assert.equal(updates, 0);
  assert.equal(idleTwins, 0);
  assert.equal(detectorBytes, 0);
  assert(marker.visible && !layer.orbit.holder.visible && !shadow.autoUpdate);
  const initial = renders;
  console.log('Roman arrival lighting renders:', initial, 'persistent targets:', targets.size);
  assert.equal(targets.size, 1, 'only the hard L2 surround is needed for a visit');
  const hard = model.meshes[0].material.envMap;
  const mission = { ...close, model: { ...close.model, work: 1 } };
  draw(mission);
  assert.equal(targets.size, 2, 'prepare the mission surround on approach');
  camera.position.copy(layer.roman.draw);
  camera.position.z += 1;
  draw(mission);
  assert.notEqual(model.meshes[0].material.envMap, hard);
  draw({ ...close, model: { ...close.model, xray: 0.5 } });
  assert.equal(model.meshes[0].material.envMap, hard);
  assert.equal(renders, initial * 2, 'switching back reuses the first surround');
  layer.group.updateMatrixWorld();
  assert.equal(submitted(), twins.length, 'the scanner can still draw every twin');
  assert(updates >= model.meshes.length && model.root.parent === layer.orbit.body && shadow.autoUpdate);
  draw({ ...close, model: { ...close.model, frames: 1, cut: 1, light: 1 } });
  const sky = model.sky.map.value;
  assert.equal(submitted(), 0);
  assert(sky && model.sky.gain.value > 0 && layer.orbit.light.group.visible);
  draw(close);
  assert.equal(model.sky.gain.value, 0);
  draw({ ...close, model: { ...close.model, frames: 42 } });
  assert.equal(model.sky.map.value, sky, 'reuse the detector canvas');
  layer.setVisible(false);
  assert(!shadow.autoUpdate && !model.root.parent);
  layer.orbit.releaseTargets();
  assert.equal(targets.size, 0);
  layer.setVisible(true);
  draw(close);
  assert.equal(targets.size, 1, 'rebuild only the active reflection after context loss');
  assert.notEqual(model.meshes[0].material.envMap, hard);
  layer.loadModel();
  assert.equal(loads.length, direct ? 1 : 2, 'reuse the installed model');
  assert.equal(preparations, loads.length, 'one preparation per model request');
  let released = 0;
  beam.geometry.addEventListener('dispose', () => released++);
  layer.dispose();
  assert.equal(released, 1);
  assert.equal(targets.size, 0);
}
console.log('Roman tracks without its model, loads once on intent or approach, and recovers on explicit retry.');
