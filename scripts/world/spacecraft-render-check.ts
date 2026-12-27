// Run with node --import tsx scripts/world/spacecraft-render-check.ts.
// Use Three's texture bookkeeping and PMREM generator without a GPU or browser.
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { WebGLTextures } from 'three/src/renderers/webgl/WebGLTextures.js';
import { WebGLProperties } from 'three/src/renderers/webgl/WebGLProperties.js';
import { makePreviewTextures, makeSpaceEnvironment, solarCellMap, foilNormalMap, hullDetailMaps } from '../../src/scene/spacecraft-render';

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
