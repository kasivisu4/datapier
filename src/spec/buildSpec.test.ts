import { describe, expect, it } from 'vitest';
import { chartWidth, columnsFor, labelMargin, rotates, shownCategories, sidewaysHeight } from './buildSpec';

describe('Chart sizes', () => {
  it('uses two columns only when two charts fit side by side', () => {
    expect(columnsFor(1000)).toBe(2);
    expect(columnsFor(600)).toBe(1);
  });

  it('draws a chart at its card width, so it is never scaled down', () => {
    expect(chartWidth(1000, 'half')).toBe(458);
    expect(chartWidth(1000, 'full')).toBe(966);
  });

  it('makes full and half the same in one column, where every chart already has a row', () => {
    expect(chartWidth(600, 'half')).toBe(chartWidth(600, 'full'));
  });

  it('gives long category labels room, within reason', () => {
    expect(labelMargin(undefined)).toBe(90);
    expect(labelMargin(5)).toBe(60);
    expect(labelMargin(26)).toBe(168);
    expect(labelMargin(80)).toBe(200);
  });

  it('draws the largest 25 of a crowded chart unless you chose a number or "all"', () => {
    expect(shownCategories({}, 151)).toBe(25);
    expect(shownCategories({}, 12)).toBeUndefined();
    expect(shownCategories({ topN: 10 }, 151)).toBe(10);
    expect(shownCategories({ topN: 0 }, 151)).toBeUndefined();
  });

  it('turns many long labels along the bottom, unless you chose otherwise', () => {
    expect(rotates({}, 25, 20)).toBe(true);
    expect(rotates({}, 5, 20)).toBe(false);
    expect(rotates({}, 25, 6)).toBe(false);
    expect(rotates({ labels: 'hide' }, 25, 20)).toBe(false);
    expect(rotates({ labels: 'rotate' }, 3, 3)).toBe(true);
  });

  it('gives sideways bars a line each, within limits', () => {
    expect(sidewaysHeight(25)).toBe(500);
    expect(sidewaysHeight(5)).toBe(220);
    expect(sidewaysHeight(100)).toBe(620);
  });
});
