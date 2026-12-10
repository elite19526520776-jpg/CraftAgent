import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';

const { name, version } = JSON.parse(await readFile('package.json', 'utf8'));
if (!process.env.npm_execpath) throw new Error('Use npm run release:local.');
const pack = spawnSync(process.execPath, [process.env.npm_execpath, 'pack', '--ignore-scripts',
  '--pack-destination', 'release'], { stdio: 'inherit' });
if (pack.status !== 0) throw new Error('npm pack failed.');
const files = [`${name}-${version}.tgz`, `${name}-skill-v${version}.zip`];
const sums = await Promise.all(files.map(async file => {
  const bytes = await readFile('release/' + file);
  return createHash('sha256').update(bytes).digest('hex') + '  ' + file;
}));
await writeFile('release/SHA256SUMS.txt', sums.join('\n') + '\n');
