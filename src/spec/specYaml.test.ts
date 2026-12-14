import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { specYaml } from './specYaml';

const dir = new URL('./__golden__/', import.meta.url);

describe('specYaml', () => {
  it('reads back as the same spec, for every recorded dashboard', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.json'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const { spec } = JSON.parse(readFileSync(new URL(f, dir), 'utf8'));
      const text = specYaml(spec, ['One', 'Two']);
      expect(parse(text), f).toEqual(spec);
    }
  });

  it('keeps awkward text as text, and a title on its own comment line', () => {
    const spec = { meta: { a: 'no', b: '1.0', c: '# not a comment', d: 'x: y', e: 'two\nlines' }, vconcat: [{ hconcat: [{ plot: [{ mark: 'barY' }], width: 5 }] }] };
    const text = specYaml(spec, ['Rate\nplot: hacked']);
    expect(parse(text)).toEqual(spec);
    expect(text).toContain('# Rate plot: hacked');
    expect(text).toContain('"no"');
    expect(specYaml({ y: { sql: 'count(*)' } })).toBe('y: { sql: count(*) }\n');
  });
});
