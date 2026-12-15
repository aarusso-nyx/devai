import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { regenerateInventory } from '../../src/inventory/regen.js';
import { withInventoryReadSnapshot } from '../../src/inventory/walker.js';

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function put(root: string, path: string, body: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), body);
}

describe('regenerateInventory admission (#294)', () => {
  it('refreshes source and discovery between regenerations while inheriting admission', async () => {
    const root = mkdtempSync(join(tmpdir(), 'devai-loop-snapshot-'));
    roots.push(root);
    put(root, 'kept.ts', '@Module() class First {}');
    put(root, 'ignored.ts', '@Module() class Ignored {}');
    const options = {
      repoRoot: root,
      timestamp: '2026-01-01T00:00:00.000Z',
      integrationHead: '0'.repeat(40),
    };

    await withInventoryReadSnapshot(
      async () => {
        const first = await regenerateInventory(options);
        put(root, 'kept.ts', '@Module() class Second {}');
        put(root, 'added.ts', '@Module() class Added {}');
        const second = await regenerateInventory(options);

        expect(first.modules.map((module) => module.file)).toEqual(['kept.ts']);
        expect(second.modules.map((module) => module.file).sort()).toEqual(['added.ts', 'kept.ts']);
        expect(first.modules[0]?.id).not.toEqual(
          second.modules.find((module) => module.file === 'kept.ts')?.id,
        );
      },
      (path) => relative(root, path) !== 'ignored.ts',
    );
  });

  it('uses an explicit regeneration admission instead of the enclosing rule', async () => {
    const root = mkdtempSync(join(tmpdir(), 'devai-loop-snapshot-'));
    roots.push(root);
    put(root, 'outer.ts', '@Module() class Outer {}');
    put(root, 'inner.ts', '@Module() class Inner {}');
    const options = {
      repoRoot: root,
      timestamp: '2026-01-01T00:00:00.000Z',
      integrationHead: '0'.repeat(40),
    };

    await withInventoryReadSnapshot(
      async () => {
        const inner = await regenerateInventory({
          ...options,
          admitFile: (path) => relative(root, path) === 'inner.ts',
        });
        const inherited = await regenerateInventory(options);
        expect(inner.modules.map((module) => module.file)).toEqual(['inner.ts']);
        expect(inherited.modules.map((module) => module.file)).toEqual(['outer.ts']);
      },
      (path) => relative(root, path) === 'outer.ts',
    );
  });

  it('applies the admission to an explicit checksum override too', async () => {
    const root = mkdtempSync(join(tmpdir(), 'devai-loop-admission-'));
    roots.push(root);
    put(root, 'kept.md', 'kept\n');
    put(root, 'ignored.md', 'ignored\n');
    const base = {
      repoRoot: root,
      timestamp: '2026-01-01T00:00:00.000Z',
      integrationHead: '0'.repeat(40),
      checksumPaths: [join(root, 'kept.md'), join(root, 'ignored.md')],
    };

    const open = await regenerateInventory(base);
    const admitted = await regenerateInventory({
      ...base,
      admitFile: (path) => relative(root, path) !== 'ignored.md',
    });

    expect(Object.keys(open.checksums)).toEqual(['ignored.md', 'kept.md']);
    expect(Object.keys(admitted.checksums)).toEqual(['kept.md']);
  });
});
