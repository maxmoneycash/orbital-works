/** Run with npx tsx scripts/check.ts after building. Each suite gets its own
 * clock, globals and worker state, and runs from the root of the checkout. */
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

if (!existsSync('dist/sw.js')) {
  console.error('Build the production app first with npm run build.');
  process.exit(1);
}

let count = 0;
for (const area of ['world', 'voyage', 'found', 'sources', 'passes', 'time']) {
  const dir = join('scripts', area);
  const suites = readdirSync(dir).filter(file => /(^|-)check\.(ts|mjs)$/.test(file)).sort();
  if (!suites.length) throw new Error('No checks found in ' + dir);
  for (const suite of suites) {
    const file = join(dir, suite);
    const runner = suite.endsWith('.ts') ? process.execArgv : [];
    const args = ['offline-check.mjs', 'recovery-check.mjs'].includes(suite) ? ['dist'] : [];
    console.log('\n' + file);
    const result = spawnSync(process.execPath, [...runner, file, ...args], { stdio: 'inherit' });
    if (result.error) throw result.error;
    if (result.status !== 0) {
      console.error('Failed ' + file);
      process.exit(result.status || 1);
    }
    count++;
  }
}
console.log('\nPassed ' + count + ' suites.');
