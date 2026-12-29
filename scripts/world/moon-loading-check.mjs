import assert from 'node:assert/strict';
import { readFileSync, statSync } from 'node:fs';
import { mock } from 'node:test';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';

// Run the tracker loader through construction of the two globes. Keep Three's
// real geometry, uniforms and texture lifetimes, replacing the network and GPU.
const app = readFileSync('src/app.ts', 'utf8');
const start = app.indexOf('private async loadTextures()');
const end = app.indexOf('this.scene3d.add(this.moonScene.mesh)', start);
const prepare = app.match(/private async prepare\([\s\S]*?\n  }/)?.[0];
const loss = app.match(/this\.renderer\.domElement\.addEventListener\('webglcontextlost'[\s\S]*?\n    }\);/)?.[0];
assert(start > 0 && end > start && prepare && loss);
const { outputFiles } = await build({
  stdin: { loader: 'ts', resolveDir: process.cwd(), contents: `
    import * as THREE from 'three';
    import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
    import { Earth } from './src/scene/earth';
    import { MoonScene } from './src/scene/moon-scene';
    import { Atmosphere } from './src/scene/atmosphere';
    import { CloudLayer } from './src/scene/cloud-layer';
    import { PostProcessing } from './src/scene/post-processing';
    import { trackerTexture } from './src/scene/tracker-texture';
    export class App { watchLoss() { ${loss} } ${prepare} ${app.slice(start, end)} } }
    export { THREE, PostProcessing, GTAOPass };
  ` },
  loader: { '.glsl': 'text' }, write: false, bundle: true, format: 'cjs',
});

const small = '/textures/moon/color.lite.webp';
const color = '/textures/moon/color.webp';
const relief = '/textures/moon/displacement.webp';
const size = path => statSync('public' + path).size;
const settle = () => new Promise(resolve => setImmediate(resolve));

mock.timers.enable({ apis: ['setTimeout'] });
async function startup(lite, scene = 'space') {
  const requests = [];
  class Image {
    set src(path) {
      this.path = path;
      if (path.startsWith('/textures/moon/')) requests.push(this);
      else queueMicrotask(() => this.onload?.());
    }
    removeAttribute(name) { assert.equal(name, 'src'); }
  }
  const page = {
    module: {}, performance, setTimeout, clearTimeout, Image,
    window: { innerWidth: 390, innerHeight: 844 },
    document: { createElement: () => ({ getContext: () => ({ fillRect() {} }) }) },
    settingsStore: { graphics: { sphereDetail: 32 } }, uiStore: {}, worldStore: { scene },
  };
  runInNewContext(outputFiles[0].text, page);
  const { App, THREE, PostProcessing } = page.module.exports;
  const tracker = Object.assign(new App(), {
    liteMode: lite, loadStars() {}, setLoading() {}, skyTurn: new THREE.Quaternion(),
    scene3d: new THREE.Scene(), pole: { ready: true, load() {} }, renderer: {
      domElement: Object.assign(new EventTarget(), { height: 1688 }),
      getSize: size => size.set(390, 844), getPixelRatio: () => 2,
      initTexture(t) { assert(!t.image.path.startsWith('/textures/moon/')); },
    },
  });
  const load = tracker.loadTextures();
  await settle();
  const moonPaths = () => requests.map(img => img.path);
  const expected = !lite && scene === 'base' ? [small, color, relief] : [small];
  assert.deepEqual(moonPaths(), expected, 'only a direct lunar handoff starts with detail');
  assert(tracker.earth, 'even a stalled small Moon must not hold Earth');
  await load;
  const earth = tracker.earth.mesh.material.uniforms;
  assert.equal(earth.dayTexture.value.image.path, '/textures/earth/color' + (lite ? '.lite' : '') + '.webp');
  assert.equal(earth.normalMap.value?.image.path, lite ? undefined : '/textures/earth/normal.webp');
  assert.equal(earth.displacementMap.value?.image.path, lite ? undefined : '/textures/earth/displacement.webp');
  const moon = tracker.moonScene, u = moon.mesh.material.uniforms;
  assert.equal(u.hasDisplacement.value, 0);
  moon.update(26362);
  moon.mesh.updateMatrixWorld(true);
  function frame(distance, fov = 45) {
    const camera = new THREE.PerspectiveCamera(fov, 390 / 844);
    camera.position.copy(moon.drawPos);
    camera.position.z += distance;
    camera.updateMatrixWorld();
    const view = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    assert(new THREE.Frustum().setFromProjectionMatrix(view).intersectsObject(moon.mesh));
    moon.mesh.onBeforeRender(tracker.renderer, tracker.scene3d, camera);
  }
  frame(128);
  assert.deepEqual(moonPaths(), expected, 'a distant Moon requests no more detail');
  function loseContext(afterRoman = false) {
    const post = tracker.postProcessing = new PostProcessing(tracker.renderer, tracker.scene3d, new THREE.PerspectiveCamera());
    if (afterRoman) {
      post.aoType = page.module.exports.GTAOPass;
      post.setAO(true);
      post.setAO(false);
    }
    tracker.watchLoss();
    const old = new Set([post.composer.readBuffer, post.composer.writeBuffer, post.bloomPass.renderTargetBright,
      ...post.bloomPass.renderTargetsHorizontal, ...post.bloomPass.renderTargetsVertical,
      post.aoPass?.gtaoRenderTarget, post.aoPass?.pdRenderTarget, post.aoPass?.normalRenderTarget,
      post.smaaPass.edgesRT, post.smaaPass.weightsRT, u.map.value, u.displacementMap.value].filter(Boolean));
    for (const item of old) item.addEventListener('dispose', () => old.delete(item));
    const event = new Event('webglcontextlost', { cancelable: true });
    tracker.renderer.domElement.dispatchEvent(event);
    assert(event.defaultPrevented && page.worldStore.graphicsLost);
    assert.equal(old.size, 0, 'detach all lost GPU handles before a resize or preview replacement');
    post.setSize(844, 390);
  }
  return { moon, u, frame, loseContext, moonPaths, approach: () => tracker.prepare('pole'), image: path => requests.findLast(img => img.path === path) };
}

try {
  const lite = await startup(true, 'base');
  lite.image(small).onerror();
  const thumb = '/textures/moon/thumb.lite.webp';
  lite.image(thumb).onload();
  await settle();
  lite.frame(2);
  lite.moon.loadDetail();
  assert.deepEqual(lite.moonPaths(), [small, thumb]);
  assert.equal(lite.u.map.value.image.path, thumb);

  const zoom = await startup(false);
  // At the same range in a phone viewport, narrowing the field of view
  // increases the apparent diameter from 30 to 140 pixels without a lock.
  zoom.frame(80);
  assert.deepEqual(zoom.moonPaths(), [small]);
  zoom.frame(80, 10);
  assert.deepEqual(zoom.moonPaths().sort(), [small, color, relief].sort());
  zoom.frame(2);
  zoom.moon.loadDetail();
  const late = zoom.image(small).onload;
  zoom.image(color).onload();
  zoom.image(relief).onload();
  await settle();
  late();
  await settle();
  assert.notEqual(zoom.u.map.value.image, zoom.image(color), 'wait for a visible draw');
  assert.equal(zoom.u.hasDisplacement.value, 0);
  zoom.moon.setSphereDetail(64);
  zoom.frame(2);
  assert.equal(zoom.u.map.value.image.path, color);
  assert.equal(zoom.u.hasDisplacement.value, 0, 'spread simultaneous upgrades across draws');
  zoom.frame(2);
  assert.equal(zoom.moonPaths().length, 3);
  assert.equal(zoom.u.hasDisplacement.value, 1);
  zoom.loseContext(true);
  for (const [uniform, path] of [[zoom.u.map, color], [zoom.u.displacementMap, relief]]) {
    assert.equal(uniform.value.image, zoom.image(path), 'retain the decoded image for graphics recovery');
    assert.equal(uniform.value.flipY, false);
  }

  const failed = await startup(false);
  failed.image(small).onload();
  await settle();
  await failed.approach();
  mock.timers.tick(4000);
  await settle();
  assert.equal(failed.u.map.value.image.path, small, 'a timeout must not replace a real image with a placeholder');
  failed.image(color).onerror();
  failed.image(relief).onerror();
  await settle();
  for (let frame = 0; frame < 60; frame++) failed.frame(2);
  assert.equal(failed.u.map.value.image.path, small, 'a failed upgrade must keep the usable image');
  assert.equal(failed.u.hasDisplacement.value, 0);
  assert.equal(failed.moonPaths().length, 3, 'no per-frame retries');

  const decoding = await startup(false);
  decoding.image(small).onload();
  await decoding.approach();
  let finish;
  decoding.image(color).decode = () => new Promise(resolve => { finish = resolve; });
  decoding.image(relief).decode = async () => { throw Error('bad image'); };
  decoding.image(color).onload();
  decoding.image(relief).onload();
  await settle();
  decoding.frame(2);
  assert.equal(decoding.u.map.value.image.path, small, 'keep drawing the preview during decode');
  assert.equal(decoding.u.hasDisplacement.value, 0);
  finish();
  await settle();
  decoding.frame(2);
  assert.equal(decoding.u.map.value.image.path, color);

  const direct = await startup(false, 'base');
  direct.image(small).onload();
  await settle();
  direct.loseContext();
  assert.equal(direct.u.map.value.image, direct.image(small), 'recover a preview while both upgrades are pending');
  let freed = 0;
  direct.u.map.value.addEventListener('dispose', () => freed++);
  direct.image(color).onload();
  direct.image(relief).decode = () => new Promise(resolve => { finish = resolve; });
  direct.image(relief).onload();
  mock.timers.tick(45000);
  finish();
  await settle();
  assert.equal(freed, 0, 'keep the preview until the replacement is bound');
  direct.frame(2);
  assert.equal(freed, 1, 'release preview storage on replacement');
  assert.equal(direct.u.map.value.image.path, color);
  assert.equal(direct.u.hasDisplacement.value, 0);
  await direct.approach();
  await direct.approach();
  assert.deepEqual(direct.moonPaths(), [small, color, relief, relief], 'retry only the stalled layer once');
  direct.image(relief).onload();
  await settle();
  direct.frame(2);
  assert.equal(direct.u.hasDisplacement.value, 1);
} finally {
  mock.timers.reset();
}
console.log(`Distant Moon uses ${size(small)} B and saves ${size(color) + size(relief) - size(small)} B at startup.`);
