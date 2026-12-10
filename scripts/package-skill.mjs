import { mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import AdmZip from 'adm-zip';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));
const source = join('skills', 'craftagent');
const output = join('release', `craftagent-skill-v${version}.zip`);
const zip = new AdmZip();
const timestamp = new Date(2000, 0, 1, 0, 0, 0);
async function add(folder, zipFolder) {
  const entries = await readdir(folder, { withFileTypes: true });
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const file = join(folder, entry.name);
    const name = zipFolder + '/' + entry.name;
    if (entry.isDirectory()) await add(file, name);
    else if (entry.isFile()) {
      zip.addFile(name, await readFile(file));
      zip.getEntry(name).header.time = timestamp;
    }
  }
}
await add(source, 'craftagent');
zip.addFile('craftagent/LICENSE', await readFile('LICENSE'));
zip.getEntry('craftagent/LICENSE').header.time = timestamp;
await mkdir('release', { recursive: true });
zip.writeZip(output);
console.log(output);
