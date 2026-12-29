// Exercise Three's real composer without a GL context. Only the optional
// module crosses the fixture boundary, so we can fail its first request.
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { build } from 'esbuild';
import { PerspectiveCamera, Scene } from 'three';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';

const aoPath = 'three/examples/jsm/postprocessing/GTAOPass.js';
const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { PostProcessing } from './src/scene/post-processing';
    export { DEFAULT_PRESET, getPresetSettings } from './src/graphics';
  ` },
  write: false, bundle: true, format: 'cjs', external: [aoPath], supported: { 'dynamic-import': false },
});
const settle = () => new Promise(done => setImmediate(done));
for (const approach of ['warm', 'interrupted', 'offline']) {
  const offline = approach === 'offline';
  let requests = 0, warnings = 0;
  const window = { innerWidth: 1366, innerHeight: 768 };
  const page = {
    module: {}, performance, window, Image: class {}, console: { warn() { warnings++; } },
    require(path) {
      assert.equal(path, aoPath);
      if (++requests === 1 && offline) throw new Error('fixture offline');
      return { GTAOPass };
    },
  };
  runInNewContext(outputFiles[0].text, page);
  const { PostProcessing, getPresetSettings, DEFAULT_PRESET } = page.module.exports;
  const post = new PostProcessing({
    getSize: size => size.set(window.innerWidth, window.innerHeight), getPixelRatio: () => 2,
  }, new Scene(), new PerspectiveCamera());
  const passes = post.composer.passes;
  for (const preset of [DEFAULT_PRESET, 'standard', DEFAULT_PRESET]) {
    const graphics = getPresetSettings(preset);
    post.setAntiAliasing(graphics.antiAliasing);
    post.setBloomEnabled(graphics.bloom);
    assert.equal(passes[1].enabled, graphics.bloom);
    assert.equal(passes[2].enabled, graphics.antiAliasing === 'smaa');
  }
  for (let i = 0; i < 60; i++) post.setAO(false);
  await settle();
  assert.equal(requests, 0, 'no AO module at startup');
  assert.equal(passes.length, 4);

  if (offline) {
    post.setAO(true);
    await settle();
    for (let i = 0; i < 60; i++) post.setAO(true);
    await settle();
    assert.equal(requests, 1, 'no retry storm');
    assert.equal(warnings, 1);
    post.setAO(false);
    post.setAO(true);
  } else {
    post.prepareAO();
    post.prepareAO();
    if (approach === 'interrupted') {
      post.setAO(true);
      post.setAO(false); // left before the chunk arrived
    }
  }
  Object.assign(window, { innerWidth: 1100, innerHeight: 720 });
  post.setSize(window.innerWidth, window.innerHeight);
  await settle();
  assert.equal(requests, offline ? 2 : 1);
  assert.equal(passes.length, 4, 'no pass installed by a late import');
  post.setAO(true, 0.23);
  assert.equal(passes.length, 5);
  const pass = passes[1];
  assert(pass instanceof GTAOPass && pass.enabled);
  assert.equal(pass.width, 2200);
  assert.equal(pass.height, 1440);
  assert.equal(pass.gtaoMaterial.uniforms.radius.value, 0.23);
  post.setAO(false);
  assert(!pass.enabled);
  post.setAO(true, 0.11);
  assert.equal(pass.gtaoMaterial.uniforms.radius.value, 0.11);
  assert(pass.enabled && passes.length === 5 && passes[1] === pass);
  await settle();
  assert.equal(requests, offline ? 2 : 1);
}
console.log('Default rendering stays synchronous, Roman shading loads on intent and recovers on re-entry.');
