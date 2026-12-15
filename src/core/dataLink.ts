// Turns a link a person copies (a GitHub page, a Drive share link, s3://…) into the address of the file itself.
// Pure: it only works on the text. app/download.ts fetches.

export interface LinkedFile {
  service: string;
  /** The address to download from. */
  url: string;
  /** A name for it. It may have no extension: the contents then say what it is. */
  name: string;
  /** What to check when the link gives no data file. Empty when the website isn't one of the services below. */
  advice: string;
  /** Where GitHub keeps the file if `url` gives only a Git LFS pointer. */
  lfs?: string;
}

/** A service whose links work, as listed on the start screen. */
export interface LinkService {
  name: string;
  example: string;
  howTo: string;
}

interface Service extends LinkService {
  test: (u: URL) => boolean;
  /** Throws an Error, in words for the person, when the link can't lead to one file. */
  file: (u: URL) => { url: string; name: string; lfs?: string };
  blocked?: string;
}

const PUBLIC = 'Check that anyone with the link can open the file.';

const decode = (s: string) => { try { return decodeURIComponent(s); } catch { return s; } };
const parts = (u: URL) => u.pathname.split('/').filter(Boolean).map(decode);
const path = (p: string[]) => p.map(encodeURIComponent).join('/');
const last = (p: string[]) => p.at(-1) ?? '';
const host = (u: URL, ...names: string[]) => names.some((n) => u.hostname === n || u.hostname === `www.${n}`);

const SERVICES: Service[] = [
  {
    name: 'GitHub', example: 'https://github.com/owner/repo/blob/main/data.csv',
    howTo: 'Open the file in a public repository and copy the address. Git LFS files work too.',
    test: (u) => host(u, 'github.com', 'raw.githubusercontent.com'),
    file: (u) => {
      const p = parts(u);
      const raw = u.hostname === 'raw.githubusercontent.com';
      const kind = raw ? 'raw' : p[2];
      if ((kind !== 'blob' && kind !== 'raw') || p.length < (raw ? 4 : 5)) throw new Error('This GitHub link is not a file. Open the data file on GitHub and copy its address.');
      let at = p.slice(raw ? 2 : 3);
      if (at[0] === 'refs' && at.length > 3) at = at.slice(2);
      const rest = `${path(p.slice(0, 2))}/${path(at)}`;
      return { url: `https://raw.githubusercontent.com/${rest}`, name: last(p), lfs: `https://media.githubusercontent.com/media/${rest}` };
    },
    blocked: 'Check that the repository is public.',
  },
  {
    name: 'GitHub Gist', example: 'https://gist.github.com/user/0123abcd',
    howTo: 'Copy the gist\'s address to load its first file, or a file\'s "Raw" address to load that one.',
    test: (u) => host(u, 'gist.github.com', 'gist.githubusercontent.com'),
    file: (u) => {
      const p = parts(u);
      if (p.length < 2) throw new Error('Open one gist and copy its address.');
      if (u.hostname === 'gist.githubusercontent.com') return { url: u.href, name: last(p) };
      return { url: `https://gist.githubusercontent.com/${path(p.slice(0, 2))}/raw`, name: `gist ${p[1].slice(0, 8)}` };
    },
  },
  {
    name: 'Google Sheets', example: 'https://docs.google.com/spreadsheets/d/<id>/edit#gid=0',
    howTo: 'Share → "Anyone with the link", then copy the address. It loads the sheet that is open in the link.',
    test: (u) => host(u, 'docs.google.com') && u.pathname.startsWith('/spreadsheets/'),
    file: (u) => {
      const p = parts(u);
      const d = p.indexOf('d');
      const published = p[d + 1] === 'e';
      const id = d < 0 ? undefined : p[d + (published ? 2 : 1)];
      if (!id) throw new Error('This Google Sheets link has no sheet in it. Open the sheet and copy its address.');
      const gid = /[#&?]gid=(\d+)/.exec(u.search + u.hash)?.[1];
      const base = `https://docs.google.com/spreadsheets/d/${published ? 'e/' : ''}${encodeURIComponent(id)}`;
      return { url: `${base}/${published ? 'pub?output=csv' : 'export?format=csv'}${gid ? `&gid=${gid}` : ''}`, name: 'Google Sheet.csv' };
    },
    blocked: 'Check that the sheet is shared with "Anyone with the link".',
  },
  {
    name: 'Google Drive', example: 'https://drive.google.com/file/d/<id>/view',
    howTo: 'Right-click the file → Share → "Anyone with the link", then Copy link.',
    test: (u) => host(u, 'drive.google.com', 'docs.google.com', 'drive.usercontent.google.com'),
    file: (u) => {
      if (/^\/(document|presentation|forms)\//.test(u.pathname)) throw new Error("Google Docs, Slides and Forms aren't data files. For a table, use Google Sheets.");
      if (u.pathname.includes('/folders/')) throw new Error('This is a Google Drive folder. Open the file itself and copy its link.');
      const id = /\/file\/d\/([^/]+)/.exec(u.pathname)?.[1] ?? u.searchParams.get('id');
      if (!id) throw new Error('This Google Drive link has no file in it. Use Share → Copy link on the file.');
      const q = new URLSearchParams({ id, export: 'download', confirm: 't' });
      const key = u.searchParams.get('resourcekey');
      if (key) q.set('resourcekey', key);
      return { url: `https://drive.usercontent.google.com/download?${q}`, name: 'Google Drive file' };
    },
    blocked: 'Check that the file is shared with "Anyone with the link". Google may also refuse a file that is downloaded often.',
  },
  {
    name: 'Dropbox', example: 'https://www.dropbox.com/scl/fi/<id>/data.csv?rlkey=…',
    howTo: 'Share → Copy link, with "Anyone with the link can view".',
    test: (u) => host(u, 'dropbox.com', 'dl.dropbox.com', 'dl.dropboxusercontent.com'),
    file: (u) => {
      if (/^\/(sh|home|scl\/fo)\//.test(u.pathname)) throw new Error('This is a Dropbox folder. Share the file itself.');
      const to = new URL(u.href);
      to.hostname = 'dl.dropboxusercontent.com';
      to.searchParams.delete('dl');
      to.searchParams.delete('raw');
      return { url: to.href, name: last(parts(u)) };
    },
  },
  {
    name: 'OneDrive', example: 'https://1drv.ms/u/s!…',
    howTo: 'Share → "Anyone with the link can view" → Copy link. Microsoft sometimes refuses these downloads.',
    test: (u) => host(u, '1drv.ms', 'onedrive.live.com', 'api.onedrive.com'),
    file: (u) => {
      if (u.hostname === 'api.onedrive.com') return { url: u.href, name: 'OneDrive file' };
      const id = btoa(String.fromCharCode(...new TextEncoder().encode(u.href))).replace(/=+$/, '').replaceAll('/', '_').replaceAll('+', '-');
      return { url: `https://api.onedrive.com/v1.0/shares/u!${id}/root/content`, name: 'OneDrive file' };
    },
    blocked: 'OneDrive refused the download. If anyone with the link can open the file, download it and load it from your computer.',
  },
  {
    name: 'SharePoint', example: 'https://contoso.sharepoint.com/:x:/g/…',
    howTo: 'Share → "Anyone with the link" → Copy link. Most organisations refuse these downloads.',
    test: (u) => u.hostname.endsWith('.sharepoint.com'),
    file: (u) => {
      const to = new URL(u.href);
      to.searchParams.set('download', '1');
      return { url: to.href, name: /\.\w+$/.test(u.pathname) ? last(parts(u)) : 'SharePoint file' };
    },
    blocked: 'SharePoint usually refuses downloads from other websites. Download the file, then load it from your computer.',
  },
  {
    name: 'Box', example: 'https://app.box.com/shared/static/<id>.csv',
    howTo: 'Shared link settings → copy the "Direct link".',
    test: (u) => u.hostname === 'box.com' || u.hostname.endsWith('.box.com'),
    file: (u) => {
      if (!u.pathname.includes('/shared/static/')) throw new Error('This Box link opens a page, not the file. In the shared link settings, copy the "Direct link".');
      return { url: u.href, name: last(parts(u)) };
    },
    blocked: 'Box refused the download. Download the file, then load it from your computer.',
  },
  {
    name: 'GitLab', example: 'https://gitlab.com/group/project/-/blob/main/data.csv',
    howTo: 'Open the file in a public project and copy the address.',
    test: (u) => host(u, 'gitlab.com') || /\/-\/(blob|raw)\//.test(u.pathname),
    file: (u) => {
      const m = /^\/(.+?)\/-\/(?:blob|raw)\/([^/]+)\/(.+)$/.exec(u.pathname);
      if (!m) throw new Error('This GitLab link is not a file. Open the data file and copy its address.');
      const [project, ref, file] = m.slice(1).map(decode);
      // GitLab's file pages don't allow other websites to read them; its API does.
      return { url: `${u.origin}/api/v4/projects/${encodeURIComponent(project)}/repository/files/${encodeURIComponent(file)}/raw?ref=${encodeURIComponent(ref)}`, name: last(file.split('/')) };
    },
    blocked: 'Check that the project is public.',
  },
  {
    name: 'Bitbucket', example: 'https://bitbucket.org/workspace/repo/src/main/data.csv',
    howTo: 'Open the file in a public repository and copy the address.',
    test: (u) => host(u, 'bitbucket.org'),
    file: (u) => {
      const p = parts(u);
      if (p.length < 5 || !['src', 'raw'].includes(p[2])) throw new Error('This Bitbucket link is not a file. Open the data file and copy its address.');
      return { url: `https://bitbucket.org/${path([p[0], p[1], 'raw', ...p.slice(3)])}`, name: last(p) };
    },
    blocked: 'Check that the repository is public.',
  },
  {
    name: 'Hugging Face', example: 'hf://datasets/owner/name/data.parquet',
    howTo: "Copy a dataset's page address (huggingface.co/datasets/owner/name) to load it, picking a part if it has several. A file page's address, or an hf:// path to a file, loads that one file.",
    test: (u) => u.protocol === 'hf:' || host(u, 'huggingface.co'),
    file: (u) => {
      let p = parts(u);
      if (u.protocol === 'hf:') {
        // hf://datasets/owner/repo@revision/path: the first word is where a web address has its host.
        const [repo, revision = 'main'] = (p[1] ?? '').split('@');
        p = [...(u.hostname === 'models' ? [] : [u.hostname]), p[0], repo, 'resolve', revision, ...p.slice(2)];
      }
      const at = p.findIndex((x) => x === 'blob' || x === 'resolve');
      if (at < 2 || p.length < at + 3) throw new Error('This Hugging Face link is not a file. Open one data file and copy its address.');
      if (p.some((x) => /[*?[]/.test(x))) throw new Error('A link to many files at once (with *) is not supported. Choose one file.');
      return { url: `https://huggingface.co/${path([...p.slice(0, at), 'resolve', ...p.slice(at + 1)])}`, name: last(p) };
    },
    blocked: 'Check that the repository is public and not gated.',
  },
  {
    name: 'S3, Google Cloud Storage, R2, Azure', example: 's3://bucket/path/data.parquet',
    howTo: "Use an s3:// or gs:// path, or the file's https address. The file must be public, and the bucket must allow reads from other websites (CORS).",
    test: (u) => ['s3:', 'gs:'].includes(u.protocol) || /(\.|^)(amazonaws\.com|storage\.googleapis\.com|r2\.dev|r2\.cloudflarestorage\.com|blob\.core\.windows\.net)$/.test(u.hostname),
    file: (u) => {
      const p = parts(u);
      if (!p.length || u.pathname.endsWith('/')) throw new Error('This link names a bucket or folder. Add the path of one file.');
      if (u.protocol === 'gs:') return { url: `https://storage.googleapis.com/${u.hostname}/${path(p)}`, name: last(p) };
      // A bucket name with dots doesn't fit Amazon's certificate as part of the host.
      if (u.protocol === 's3:') return { url: u.hostname.includes('.') ? `https://s3.amazonaws.com/${u.hostname}/${path(p)}` : `https://${u.hostname}.s3.amazonaws.com/${path(p)}`, name: last(p) };
      return { url: u.href, name: last(p) };
    },
    blocked: 'The file must be public, and the bucket needs a CORS rule that allows GET from any origin.',
  },
  {
    name: 'Any other website', example: 'https://example.com/data.csv',
    howTo: 'A direct link to the file works if the website lets other sites read it (CORS).',
    test: (u) => ['https:', 'http:'].includes(u.protocol),
    file: (u) => ({ url: u.href, name: last(parts(u)) || u.hostname }),
    blocked: '',
  },
];

/** @guide data 10 From a link
 * Paste a link to one file. The address of a file's page works too.
 *
 * {{links}}
 *
 * The file goes from that website straight to your tab, so anyone with the link must be able to open it, and the website must let other sites read it (CORS). When that fails, download the file and open it from your computer.
 */

export const LINK_SERVICES: readonly LinkService[] = SERVICES;

/** The file a link leads to. Throws an Error in words for the person when there isn't one. */
export function resolveLink(text: string): LinkedFile {
  const given = text.trim();
  if (!given) throw new Error('Paste a link first.');
  let u: URL;
  try {
    u = new URL(/^[a-z0-9]+:\/\//i.test(given) ? given : `https://${given}`);
    if (!u.hostname.includes('.') && /^https?:$/.test(u.protocol) && u.hostname !== 'localhost') throw new Error();
  } catch {
    throw new Error('This is not a link. It should look like https://example.com/data.csv.');
  }
  const service = SERVICES.find((s) => s.test(u));
  if (!service) throw new Error(`Links that start with ${u.protocol}// are not supported.`);
  return { service: service.blocked === '' ? u.hostname : service.name, advice: service.blocked ?? PUBLIC, ...service.file(u) };
}

/** Git LFS keeps large files elsewhere and leaves a short text in their place. */
export const isLfsPointer = (head: Uint8Array) => new TextDecoder().decode(head.slice(0, 60)).startsWith('version https://git-lfs.github.com/spec/');
