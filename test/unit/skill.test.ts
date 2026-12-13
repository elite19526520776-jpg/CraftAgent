import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import AdmZip from 'adm-zip';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const root = join('skills', 'craftagent');
const skill = () => readFileSync(join(root, 'SKILL.md'), 'utf8');
const references = ['building.md', 'gameplay.md', 'survival.md', 'tools.md', 'troubleshooting.md'];

describe('Agent Skills distribution', () => {
  it('uses valid limited YAML frontmatter, local links, and Codex metadata', () => {
    const parts = skill().match(/^---\r?\n([\s\S]+?)\r?\n---\r?\n/);
    expect(parts).not.toBeNull();
    const front = parse(parts![1]!);
    expect(front.name).toBe('craftagent');
    expect(front.name).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    expect(front.description.length).toBeLessThanOrEqual(1024);
    expect(front.metadata.compatibility.length).toBeLessThanOrEqual(500);
    expect(skill().split('\n').length).toBeLessThan(500);
    for (const reference of references) expect(skill()).toContain(`(references/${reference})`);
    expect(readdirSync(join(root, 'references')).sort()).toEqual(references);
    expect(parse(readFileSync(join(root, 'agents', 'openai.yaml'), 'utf8')).interface.display_name).toBe('CraftAgent');
  });

  it('builds a reproducible independent ZIP with expected scoped files', () => {
    execFileSync(process.execPath, ['scripts/package-skill.mjs']);
    const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
    const archive = `release/craftagent-skill-v${version}.zip`;
    const before = readFileSync(archive);
    execFileSync(process.execPath, ['scripts/package-skill.mjs']);
    expect(readFileSync(archive).equals(before)).toBe(true);
    const zip = new AdmZip(before);
    const filenames = ['SKILL.md', 'LICENSE', 'agents/openai.yaml', ...references.map(file => 'references/' + file)];
    expect(zip.getEntries().map(entry => entry.entryName).sort())
      .toEqual(filenames.map(file => 'craftagent/' + file).sort());
    expect(zip.readAsText('craftagent/SKILL.md')).toBe(skill());
  });
});
