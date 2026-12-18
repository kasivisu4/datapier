import { describe, expect, it } from 'vitest';
import { formatOf, storedColumnSql, storedType } from './dataFormat';
import { isLfsPointer, LINK_SERVICES, resolveLink } from './dataLink';

const bytes = (s: string) => new TextEncoder().encode(s);

describe('resolveLink', () => {
  it.each([
    ['https://github.com/o/r/blob/main/a/my%20data.csv', 'https://raw.githubusercontent.com/o/r/main/a/my%20data.csv', 'my data.csv'],
    ['github.com/o/r/raw/main/data.csv', 'https://raw.githubusercontent.com/o/r/main/data.csv', 'data.csv'],
    ['https://raw.githubusercontent.com/o/r/refs/heads/main/data.csv', 'https://raw.githubusercontent.com/o/r/main/data.csv', 'data.csv'],
    ['https://gist.github.com/u/0123abcd4567', 'https://gist.githubusercontent.com/u/0123abcd4567/raw', 'gist 0123abcd'],
    ['https://docs.google.com/spreadsheets/d/ID/edit?usp=sharing#gid=42', 'https://docs.google.com/spreadsheets/d/ID/export?format=csv&gid=42', 'Google Sheet.csv'],
    ['https://docs.google.com/spreadsheets/u/0/d/ID/edit', 'https://docs.google.com/spreadsheets/d/ID/export?format=csv', 'Google Sheet.csv'],
    ['https://docs.google.com/spreadsheets/d/e/PUB/pubhtml?gid=1', 'https://docs.google.com/spreadsheets/d/e/PUB/pub?output=csv&gid=1', 'Google Sheet.csv'],
    ['https://drive.google.com/file/d/ID/view?usp=sharing&resourcekey=K', 'https://drive.usercontent.google.com/download?id=ID&export=download&confirm=t&resourcekey=K', 'Google Drive file'],
    ['https://drive.google.com/open?id=ID', 'https://drive.usercontent.google.com/download?id=ID&export=download&confirm=t', 'Google Drive file'],
    ['https://www.dropbox.com/scl/fi/x/data.parquet?rlkey=k&dl=0', 'https://dl.dropboxusercontent.com/scl/fi/x/data.parquet?rlkey=k', 'data.parquet'],
    ['https://1drv.ms/u/s!Abc', `https://api.onedrive.com/v1.0/shares/u!${btoa('https://1drv.ms/u/s!Abc').replace(/=+$/, '')}/root/content`, 'OneDrive file'],
    ['https://contoso.sharepoint.com/:x:/g/abc?e=1', 'https://contoso.sharepoint.com/:x:/g/abc?e=1&download=1', 'SharePoint file'],
    ['https://app.box.com/shared/static/abc.csv', 'https://app.box.com/shared/static/abc.csv', 'abc.csv'],
    ['https://gitlab.com/g/sub/p/-/blob/main/d/x.csv', 'https://gitlab.com/api/v4/projects/g%2Fsub%2Fp/repository/files/d%2Fx.csv/raw?ref=main', 'x.csv'],
    ['https://bitbucket.org/w/r/src/main/d/x.csv', 'https://bitbucket.org/w/r/raw/main/d/x.csv', 'x.csv'],
    ['https://huggingface.co/datasets/o/r/blob/main/d/x.parquet', 'https://huggingface.co/datasets/o/r/resolve/main/d/x.parquet', 'x.parquet'],
    ['hf://datasets/Owner/Repo@v1/d/x.parquet', 'https://huggingface.co/datasets/Owner/Repo/resolve/v1/d/x.parquet', 'x.parquet'],
    ['hf://models/Owner/Repo/x.csv', 'https://huggingface.co/Owner/Repo/resolve/main/x.csv', 'x.csv'],
    ['s3://bucket/a/Data File.parquet', 'https://bucket.s3.amazonaws.com/a/Data%20File.parquet', 'Data File.parquet'],
    ['s3://my.bucket/x.csv', 'https://s3.amazonaws.com/my.bucket/x.csv', 'x.csv'],
    ['gs://bucket/x.csv', 'https://storage.googleapis.com/bucket/x.csv', 'x.csv'],
    [' https://example.com/x.csv?sig=1 ', 'https://example.com/x.csv?sig=1', 'x.csv'],
  ])('%s', (link, url, name) => expect(resolveLink(link)).toMatchObject({ url, name }));

  it.each([
    ['', /Paste a link/], ['not a link', /not a link/], ['ftp://example.com/x.csv', /ftp:/], ['file:///etc/passwd', /file:/],
    ['https://github.com/o/r', /not a file/], ['https://github.com/o/r/tree/main/d', /not a file/],
    ['https://docs.google.com/document/d/ID/edit', /aren't data files/], ['https://drive.google.com/drive/folders/ID', /folder/],
    ['https://www.dropbox.com/scl/fo/x/y', /folder/], ['https://app.box.com/s/abc', /Direct link/],
    ['hf://datasets/o/r/*.parquet', /one file/], ['s3://bucket/', /bucket or folder/],
  ])('refuses "%s" and says why', (link, why) => expect(() => resolveLink(link)).toThrow(why));

  it('never leaves the web: only https or http addresses come out', () => {
    for (const s of LINK_SERVICES.filter((x) => !x.example.includes('<'))) expect(resolveLink(s.example).url).toMatch(/^https:\/\//);
    expect(() => resolveLink('javascript:alert(1)')).toThrow();
  });

  it('knows a Git LFS pointer', () => {
    expect(isLfsPointer(bytes('version https://git-lfs.github.com/spec/v1\noid sha256:…'))).toBe(true);
    expect(isLfsPointer(bytes('version,count\n1,2'))).toBe(false);
  });
});

describe('formatOf', () => {
  it.each([
    ['a.csv', 'x,y', 'csv'], ['a.TSV', 'x\ty', 'csv'], ['a.csv', '[note],y', 'csv'], ['a.jsonl', '{"a":1}', 'json'],
    ['a.parquet', 'PAR1…', 'parquet'], ['Google Drive file', 'PAR1…', 'parquet'], ['download', ' [{"a":1}]', 'json'], ['download', 'a,b\n1,2', 'csv'],
  ])('%s starting "%s" is %s', (name, head, format) => expect(formatOf(name, bytes(head))).toBe(format));

  it.each([
    ['a.parquet', 'a,b', /not a Parquet file/], ['a.xlsx', 'PK\x03\x04', /Excel/], ['a.csv', '<!DOCTYPE html><html>', /web page/], ['a.csv', '', /empty/], ['a.bin', '\x01\x00\x02', /isn't a CSV/],
  ])('refuses %s starting %j', (name, head, why) => expect(() => formatOf(name, bytes(head))).toThrow(why));
});

describe('storedType', () => {
  it('keeps types, except those that need an extension', () => {
    for (const t of ['INTEGER', 'DECIMAL(12,2)', 'DATE', 'TIMESTAMP', 'TIMESTAMP_NS', 'UUID', 'BIGINT[]', 'STRUCT(a BIGINT, b VARCHAR)']) expect(storedType(t)).toBe(t);
    expect(storedType('TIMESTAMP WITH TIME ZONE')).toBe('TIMESTAMP');
    expect(storedType('TIME WITH TIME ZONE')).toBe('TIME');
    for (const t of ['JSON', 'JSON[]', '"NULL"', 'STRUCT(a TIMESTAMP WITH TIME ZONE)']) expect(storedType(t)).toBe('VARCHAR');
  });
});

describe('storedColumnSql', () => {
  it('reads a column as its stored type, and JSON text without its quotes', () => {
    expect(storedColumnSql('"a"', 'INTEGER')).toBe('"a"');
    expect(storedColumnSql('"a"', 'TIMESTAMP WITH TIME ZONE')).toBe('CAST("a" AS TIMESTAMP) AS "a"');
    expect(storedColumnSql('"a"', 'JSON[]')).toBe('CAST("a" AS VARCHAR) AS "a"');
    expect(storedColumnSql('"a"', 'JSON')).toBe(`json_extract_string("a", '$') AS "a"`);
  });
});
