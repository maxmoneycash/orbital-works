// Render the first selection before browser effects or image decodes can run.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';
import { compile } from 'svelte/compiler';

const { outputFiles } = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    export { render } from 'svelte/server';
    export { default as Places } from './src/ui/Places.svelte';
    export { default as StillSky } from './src/ui/StillSky.svelte';
    export { line } from './src/world/stops';
    export { placeById } from './src/voyage/places';
    export { file } from './src/voyage/load';
    export { worldStore as world } from './src/stores/world.svelte';
  ` },
  plugins: [{ name: 'preview-fixture', setup(builder) {
    builder.onLoad({ filter: /\.svelte\.ts$/ }, () => ({ contents: `
      export const worldStore = { stop: 'deep', scene: 'line', still: true };
      export const uiStore = {}, voyageStore = { best: {} };
    ` }));
    builder.onLoad({ filter: /\.svelte$/ }, ({ path }) => ({
      contents: compile(readFileSync(path, 'utf8'), { filename: path, generate: 'server' }).js.code,
    }));
  } }],
  bundle: true, write: false, platform: 'node', format: 'esm', define: { 'import.meta.env.BASE_URL': '"/test/"' },
});
const { render, Places, StillSky, line, placeById, file, world } =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));

for (const people of [true, false]) {
  const photos = line(people);
  const cards = photos.map(p => file(p.id + '/card.webp'));
  for (const [index, { id }] of photos.entries()) {
    const photo = placeById(id);
    Object.assign(world, { people, near: 'orion', front: id });
    const gallery = render(Places).body;
    assert.deepEqual([...gallery.matchAll(/url\('([^']+)'\)/g)].map(m => m[1]), cards, 'same preview URLs as the gallery renderer');
    assert.ok(gallery.includes(photo.credit), 'gallery credit for ' + id);
    const still = render(StillSky, { props: { initial: id, people, graphics: true } }).body;
    assert.deepEqual([...still.matchAll(/<img [^>]*src="([^"]+)"/g)].map(m => m[1]), [file(id + '/picture.webp')]);
    assert.ok(still.includes(photo.name) && still.includes(photo.credit));
    assert.ok(still.includes(`${index + 1} / ${photos.length}`), 'stay in the chosen gallery');
  }
}
console.log('ok   initial images, versioned thumbnails and attribution for every Sky and Found selection');
