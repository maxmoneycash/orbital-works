// Check the production shell, including transitive imports that Vite may move
// into shared chunks. offline-check.mjs separately opens every JS/CSS file
// through the installed worker with the network disabled.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, posix } from 'node:path';
import { gzipSync } from 'node:zlib';
import { parseAst } from 'vite';

const dir = process.argv[2] || 'dist';
const initial = new Set();
const declared = new Map();
const shells = readdirSync(dir).filter(name => name.endsWith('.html'));
shells.push('offline/index.html', 'offline/command.html');
for (const shell of shells) {
  const html = readFileSync(join(dir, shell), 'utf8');
  const urls = Array.from(
    html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)="(\/assets\/[^"]+\.(?:js|css))"/g),
    match => match[1],
  );
  assert(urls.some(path => path.endsWith('.js')), 'Missing entry script in ' + shell);
  declared.set(shell, new Set(urls));
  for (const path of urls) initial.add(path);
}

let bytes = 0, gzip = 0;
for (const path of initial) {
  if (!path.endsWith('.js')) continue;
  const code = readFileSync(join(dir, path));
  bytes += code.length;
  gzip += gzipSync(code).length;
  // Only top-level import and re-export declarations have a source here.
  // An import() expression or Vite's array of preload candidates is lazy.
  for (const node of parseAst(code.toString()).body) {
    if (!node.source) continue;
    const dependency = posix.resolve(posix.dirname(path), node.source.value);
    for (const [shell, urls] of declared) {
      if (urls.has(path)) assert(urls.has(dependency), 'Extra startup round trip in ' + shell + ' for ' + dependency);
    }
  }
}
console.log('Static JavaScript across', shells.length, 'shells:', bytes, 'bytes,', gzip, 'gzip');

const assets = readdirSync(join(dir, 'assets'));
for (const name of ['CatchGame', 'VoyageView', 'engine', 'GTAOPass', 'encounter', 'model-detail']) {
  const files = assets.filter(file => file.startsWith(name + '-') && /\.(js|css)$/.test(file));
  assert(files.some(file => file.endsWith('.js')), name + ' should have a separate chunk');
  for (const file of files) assert(!initial.has('/assets/' + file), 'Loaded on entry: ' + file);
}
