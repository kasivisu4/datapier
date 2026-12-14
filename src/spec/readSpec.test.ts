import { describe, expect, it } from 'vitest';
import { lineNaming, readSpec } from './readSpec';

const problem = (text: string) => { const r = readSpec(text); return r.ok ? null : r.problem; };

describe('readSpec', () => {
  it('reads YAML and JSON', () => {
    const spec = { plot: [{ mark: 'barY', x: 'region' }], width: 400 };
    expect(readSpec('plot:\n  - mark: barY\n    x: region\nwidth: 400\n')).toEqual({ ok: true, spec });
    expect(readSpec(JSON.stringify(spec, null, 2))).toEqual({ ok: true, spec });
  });

  it('says which line a mistake is on', () => {
    expect(problem('width: 400\nplot: [1, 2\nheight: 5\n')?.line).toBeGreaterThan(1);
    expect(problem('plot: []\nwidth: 1\nwidth: 2\n')).toMatchObject({ line: 3 });
  });

  it('finds the line a drawing error names', () => {
    expect(lineNaming('plot:\n  - mark: barZ\n', 'Unrecognized mark type: barZ')).toBe(2);
    expect(lineNaming('a: x\nb: x\n', 'Unknown: x')).toBeUndefined();
    expect(lineNaming('a: x', 'No name here')).toBeUndefined();
  });

  it('refuses text that is not a spec, and loading other data', () => {
    expect(problem('')?.message).toContain('plot');
    expect(problem('- 1\n- 2')?.message).toContain('plot');
    expect(problem('plot: []\ndata:\n  x: { file: "https://example.com/x.csv" }')).toMatchObject({ line: 2 });
    expect(problem('config: { extensions: spatial }\nplot: []')).toMatchObject({ line: 1 });
  });
});
