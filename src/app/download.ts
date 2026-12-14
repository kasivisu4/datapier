// Downloads the file behind a link, straight from the website that holds it to this tab.
import { formatOf } from '../core/dataFormat';
import { isLfsPointer, type LinkedFile } from '../core/dataLink';
import { logStart } from './log';

const MAX_DOWNLOAD = 1024 ** 3;

export async function download(link: LinkedFile, onProgress: (text: string) => void): Promise<File> {
  // A link's query can hold a key to the file, so the log keeps only the address before it.
  const done = logStart({ kind: 'app', source: 'Open a link', title: `Download ${link.name} from ${link.service}`, request: { address: link.url.split('?')[0] } });
  try {
    let blob = await get(link.url, link, onProgress);
    if (link.lfs && isLfsPointer(await head(blob))) blob = await get(link.lfs, link, onProgress);
    try {
      formatOf(link.name, await head(blob));
    } catch (e) {
      // A private file often answers with a sign-in page rather than an error.
      throw new Error(`${(e as Error).message} ${link.advice}`.trim());
    }
    done({ response: { bytes: blob.size } });
    return new File([blob], link.name);
  } catch (e) {
    done({ status: 'error', error: (e as Error).message });
    throw e;
  }
}

const head = async (blob: Blob) => new Uint8Array(await blob.slice(0, 1024).arrayBuffer());

async function get(url: string, link: LinkedFile, onProgress: (text: string) => void): Promise<Blob> {
  const tooLarge = () => new Error('This file is larger than 1 GB, which is more than a browser tab can work with.');
  let res: Response;
  try {
    res = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' });
  } catch {
    // The browser gives no reason: offline, no such website, or one that doesn't allow other sites to read it.
    throw new Error(`The file couldn't be downloaded from ${new URL(url).host}. ${link.advice || "The website may not let other sites read its files. If the link is right, download the file and load it from your computer."}`);
  }
  if (res.status === 404) throw new Error(`There is no file at this link, or it is private. ${link.advice}`.trim());
  if (!res.ok) throw new Error(`${new URL(url).host} refused the download (HTTP ${res.status}). ${link.advice}`.trim());
  const total = Number(res.headers.get('content-length')) || 0;
  if (total > MAX_DOWNLOAD) { await res.body?.cancel(); throw tooLarge(); }
  const parts: BlobPart[] = [];
  let size = 0, shown = 0;
  const reader = res.body!.getReader();
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    parts.push(part.value as BlobPart);
    size += part.value.byteLength;
    if (size > MAX_DOWNLOAD) { await reader.cancel(); throw tooLarge(); }
    if (performance.now() - shown > 200) {
      shown = performance.now();
      onProgress(`Downloading from ${link.service}… ${(size / 1024 ** 2).toFixed(1)} MB`);
    }
  }
  return new Blob(parts);
}
