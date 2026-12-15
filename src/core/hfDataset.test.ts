import { describe, expect, it } from 'vitest';
import { aboutPart, chosenPart, datasetOf, readParts } from './hfDataset';

describe('datasetOf', () => {
  it('reads a dataset page in its usual forms', () => {
    expect(datasetOf('https://huggingface.co/datasets/scikit-learn/adult-census-income')).toEqual({ repo: 'scikit-learn/adult-census-income' });
    expect(datasetOf('huggingface.co/datasets/owner/name/tree/main')).toEqual({ repo: 'owner/name' });
    expect(datasetOf('hf://datasets/owner/name')).toEqual({ repo: 'owner/name' });
    expect(datasetOf('hf://datasets/owner/name@v2')).toEqual({ repo: 'owner/name' });
    expect(datasetOf('https://huggingface.co/datasets/imdb')).toEqual({ repo: 'imdb' });
  });

  it('keeps the part the viewer was showing', () => {
    expect(datasetOf('https://huggingface.co/datasets/o/n/viewer/default/test')).toEqual({ repo: 'o/n', config: 'default', split: 'test' });
    expect(datasetOf('https://huggingface.co/datasets/o/n/viewer/plain_text')).toEqual({ repo: 'o/n', config: 'plain_text' });
    expect(datasetOf('https://huggingface.co/datasets/o/n?config=a&split=b')).toEqual({ repo: 'o/n', config: 'a', split: 'b' });
  });

  it("leaves files and other websites to the file links", () => {
    expect(datasetOf('https://huggingface.co/datasets/o/n/blob/main/data.csv')).toBeNull();
    expect(datasetOf('https://huggingface.co/datasets/o/n/resolve/main/data.parquet')).toBeNull();
    expect(datasetOf('hf://datasets/o/n/data.parquet')).toBeNull();
    expect(datasetOf('https://huggingface.co/o/some-model')).toBeNull();
    expect(datasetOf('hf://o/some-model')).toBeNull();
    expect(datasetOf('https://huggingface.co/datasets')).toBeNull();
    expect(datasetOf('https://github.com/o/n')).toBeNull();
    expect(datasetOf('not a link at all')).toBeNull();
  });
});

const file = (config: string, split: string, filename: string, size: number) => ({ dataset: 'o/n', config, split, filename, size, url: `https://huggingface.co/datasets/o/n/resolve/refs%2Fconvert%2Fparquet/${config}/${split}/${filename}` });

/** A fetch that answers like Hugging Face's dataset API, from what it is given. */
function api(answers: Record<string, { status?: number; body: unknown }>) {
  const asked: string[] = [];
  const get = async (url: string) => {
    asked.push(url);
    const what = new URL(url).pathname.slice(1);
    const a = answers[what] ?? { status: 404, body: { error: 'not found' } };
    return new Response(JSON.stringify(a.body), { status: a.status ?? 200 });
  };
  return { get, asked };
}

describe('readParts', () => {
  it('groups the files by part, in order, with rows and size, training part first', async () => {
    const { get, asked } = api({
      parquet: { body: { parquet_files: [
        file('default', 'test', '0000.parquet', 100),
        file('default', 'train', '0010.parquet', 300),
        file('default', 'train', '0002.parquet', 200),
      ] } },
      size: { body: { size: { splits: [{ config: 'default', split: 'train', num_rows: 5000 }, { config: 'default', split: 'test', num_rows: 9000 }] } } },
    });
    const parts = await readParts('o/n', get);
    expect(parts.map((p) => p.id)).toEqual(['default/train', 'default/test']);
    expect(parts[0].urls.map((u) => u.split('/').at(-1))).toEqual(['0002.parquet', '0010.parquet']);
    expect(parts[0]).toMatchObject({ rows: 5000, bytes: 500 });
    expect(asked[0]).toBe('https://datasets-server.huggingface.co/parquet?dataset=o%2Fn');
  });

  it('opens without row counts when the sizes are missing', async () => {
    const { get } = api({ parquet: { body: { parquet_files: [file('a', 'x', '0000.parquet', 2_000_000)] } } });
    const [p] = await readParts('o/n', get);
    expect(p.rows).toBe(0);
    expect(aboutPart(p)).toBe('2 MB');
  });

  it('says so for a private, gated or missing dataset', async () => {
    const { get } = api({ parquet: { status: 401, body: { error: 'The dataset does not exist, or is not accessible without authentication' } } });
    await expect(readParts('o/secret', get)).rejects.toThrow('There is no public dataset called "o/secret"');
  });

  it('says so when there is no Parquet copy', async () => {
    const { get } = api({ parquet: { body: { parquet_files: [] } }, size: { body: {} } });
    await expect(readParts('o/n', get)).rejects.toThrow("hasn't made a Parquet copy");
  });

  it('says so when Hugging Face is out of reach', async () => {
    await expect(readParts('o/n', async () => { throw new TypeError('Failed to fetch'); })).rejects.toThrow("couldn't be reached");
  });
});

describe('chosenPart', () => {
  const parts = [
    { config: 'default', split: 'train', id: 'default/train', urls: [], rows: 10, bytes: 1 },
    { config: 'default', split: 'test', id: 'default/test', urls: [], rows: 5, bytes: 1 },
  ];
  it('takes the first part unless one is named', () => {
    expect(chosenPart(parts, {}).id).toBe('default/train');
    expect(chosenPart(parts, { split: 'test' }).id).toBe('default/test');
    expect(chosenPart(parts, { part: 'default/test' }).id).toBe('default/test');
  });
  it('names the parts there are when the one asked for is not', () => {
    expect(() => chosenPart(parts, { part: 'default/validation' })).toThrow('Its parts are default/train, default/test.');
  });
});

describe('aboutPart', () => {
  it('says rows and size in words', () => {
    expect(aboutPart({ config: 'd', split: 't', id: 'd/t', urls: [], rows: 16_558_052, bytes: 1_034_654_574 })).toBe('16,558,052 rows · 1.0 GB');
  });
});
