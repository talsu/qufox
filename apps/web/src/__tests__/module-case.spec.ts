// @vitest-environment node
import { expect, it } from 'vitest';
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';

function conflicts(paths: string[]) {
  const stems = new Map<string, string>();
  const duplicates: string[][] = [];
  for (const file of paths) {
    if (!/\.tsx?$/.test(file) || file.endsWith('.d.ts')) continue;
    const key = file
      .replace(/\.tsx?$/, '')
      .normalize('NFC')
      .toLowerCase();
    const first = stems.get(key);
    if (first) duplicates.push([first, file]);
    else stems.set(key, file);
  }
  return duplicates;
}

it('detects ambiguous extensionless imports on the default macOS filesystem', () => {
  const pair = ['channels/UnreadsView.tsx', 'channels/unreadsView.ts'];
  expect(conflicts([...pair, 'other/UnreadsView.ts'])).toEqual([pair]);
});

it('keeps web module stems unique on both Linux and macOS', () => {
  const root = join(__dirname, '..');
  const files: string[] = [];
  function walk(dir: string) {
    for (const item of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, item.name);
      if (item.isDirectory()) walk(path);
      else if (item.isFile()) files.push(relative(root, path));
    }
  }
  walk(root);
  expect(conflicts(files)).toEqual([]);
});
