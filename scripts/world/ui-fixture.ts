import { readFileSync } from 'node:fs';
import { build, transform } from 'esbuild';
import { compileModule } from 'svelte/compiler';

// Exercise the same reactive getters used by the plots, including invalidation.
const filename = 'src/stores/ui.svelte.ts';
const moduleJs = await transform(readFileSync(filename, 'utf8'), { loader: 'ts' });
const compiled = compileModule(moduleJs.code, { filename, generate: 'client', dev: false });
const { outputFiles } = await build({
  stdin: { contents: compiled.js.code, resolveDir: 'src/stores' },
  bundle: true, platform: 'node', format: 'esm', write: false,
});
export const { uiStore: ui }: typeof import('../../src/stores/ui.svelte') =
  await import('data:text/javascript;base64,' + Buffer.from(outputFiles[0].contents).toString('base64'));
