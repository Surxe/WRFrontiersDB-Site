/**
 * The block-reading rules (tree.ts) against the data repo: a preset's module
 * list, flattened depth-first the way the game prints a robot, must read back
 * to the preset's own slot tree. This is the evidence for the left-shoulder
 * and deeper-parent rules.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import {
  isReading,
  readBlock,
  type MountRegistry,
} from '../../src/scripts/log_import/tree';
import { selectionFromPreset } from '../../src/scripts/robot/build/graph';
import { refToId } from '../../src/utils/object_reference';
import type { CharacterPreset } from '../../src/types/character_preset';

const data = path.join(process.cwd(), 'WRFrontiersDB-Data');
const registry = JSON.parse(
  fs.readFileSync(path.join(data, 'index', 'build_codes.json'), 'utf8')
) as MountRegistry;
const presets = JSON.parse(
  fs.readFileSync(
    path.join(data, 'current', 'Objects', 'CharacterPreset.json'),
    'utf8'
  )
) as Record<string, CharacterPreset>;

/** A preset's printed ids: depth-first, children in module-list order. */
function printed(modules: CharacterPreset['modules']): string[] {
  const children = new Map<number, number[]>();
  modules.forEach((m, i) => {
    const list = children.get(m.parent_socket_index) ?? [];
    list.push(i);
    children.set(m.parent_socket_index, list);
  });
  const out: string[] = [];
  const walk = (i: number): void => {
    out.push(refToId(modules[i].module_ref).replace(/\.\d+$/, ''));
    for (const c of children.get(i) ?? []) walk(c);
  };
  for (const root of children.get(-1) ?? []) walk(root);
  return out;
}

describe('readBlock on the data repo presets', () => {
  const known = (id: string) => registry.modules[id] !== undefined;
  const readable = Object.values(presets).filter(
    (p) =>
      p.modules.length > 0 &&
      p.modules.every((m) => known(refToId(m.module_ref)))
  );

  it('has presets to check', () => {
    expect(readable.length).toBeGreaterThan(100);
  });

  it('reads every preset back to its own slot tree', () => {
    const wrong = readable
      .filter((p) => {
        const r = readBlock(printed(p.modules), registry);
        return (
          !isReading(r) ||
          JSON.stringify(sorted(r.selection)) !==
            JSON.stringify(sorted(selectionFromPreset(p.modules)))
        );
      })
      .map((p) => p.id);
    expect(wrong).toEqual([]);
  });

  it('finds the left shoulder added before the right in every preset', () => {
    const order = readable.flatMap((p) => {
      const sockets = p.modules.map((m) => m.socket_name);
      const l = sockets.indexOf('Shoulder_L');
      const r = sockets.indexOf('Shoulder_R');
      return l >= 0 && r >= 0 ? [l < r] : [];
    });
    expect(order.length).toBeGreaterThan(100);
    expect(order.every(Boolean)).toBe(true);
  });
});

function sorted(o: Record<string, string>): [string, string][] {
  return Object.entries(o).sort(([a], [b]) => a.localeCompare(b));
}
