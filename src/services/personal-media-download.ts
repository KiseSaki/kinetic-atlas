import { hasImageSignature } from './media-cache-integrity';
import { PERSONAL_MEDIA_MAX_FILE_BYTES, type PersonalMediaResource } from './personal-media-catalog';

export type PersonalMediaFetch = (url: string, init: RequestInit) => Promise<Pick<Response,
  'status' | 'url' | 'redirected' | 'headers' | 'body'>>;

export interface PersonalMediaDownload {
  bytes: Uint8Array;
  md5: string;
}

/** 检查 GIF 帧和扩展的子块是否完整，避免只解码首帧就接收损坏动图。 */
function completeGif(bytes: Uint8Array): boolean {
  if (bytes.length < 14 || !(bytes[6] || bytes[7]) || !(bytes[8] || bytes[9])) return false;
  const colorTable = (flags: number) => flags & 0x80 ? 3 << ((flags & 7) + 1) : 0;
  let offset = 13 + colorTable(bytes[10]!);
  let hasFrame = false;
  while (offset < bytes.length) {
    const block = bytes[offset++];
    if (block === 0x3b) return hasFrame && offset === bytes.length;
    if (block === 0x2c) {
      if (offset + 9 >= bytes.length || !(bytes[offset + 4] || bytes[offset + 5]) || !(bytes[offset + 6] || bytes[offset + 7])) return false;
      offset += 9 + colorTable(bytes[offset + 8]!);
      const codeSize = bytes[offset++];
      if (codeSize === undefined || codeSize < 2 || codeSize > 8 || !bytes[offset]) return false;
      hasFrame = true;
    } else if (block === 0x21) {
      offset += 1;
    } else return false;
    for (;;) {
      const size = bytes[offset++];
      if (size === undefined) return false;
      if (!size) break;
      offset += size;
    }
  }
  return false;
}

/** HTTPS 条件读取只接受同一对象。新的 ETag 必须由设备实际计算并比对。 */
export async function downloadPersonalMedia(
  fetchMedia: PersonalMediaFetch, resource: PersonalMediaResource, previousMd5: string, signal: AbortSignal,
): Promise<PersonalMediaDownload | null> {
  const request = new AbortController();
  const abort = () => request.abort();
  signal.addEventListener('abort', abort, { once: true });
  if (signal.aborted) abort();
  const timer = setTimeout(abort, 30_000);
  let response: Awaited<ReturnType<PersonalMediaFetch>> | undefined;
  try {
    if (request.signal.aborted) throw new Error('媒体更新已停止。');
    response = await fetchMedia(resource.url, {
      method: 'GET', signal: request.signal, redirect: 'error', credentials: 'omit', cache: 'no-store',
      headers: { Accept: resource.mime, 'If-None-Match': `"${previousMd5}"`, 'Cache-Control': 'no-cache' },
    });
    if (request.signal.aborted || response.redirected || response.url !== resource.url) throw new Error('媒体地址无效。');
    const etag = response.headers.get('etag');
    if (response.status === 304 && (!etag || etag.toLowerCase() === `"${previousMd5}"`)) return null;
    const md5 = /^"([a-f0-9]{32})"$/iu.exec(etag ?? '')?.[1]?.toLowerCase();
    const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    const encoding = response.headers.get('content-encoding')?.trim().toLowerCase();
    const length = response.headers.get('content-length');
    const size = length && /^\d+$/u.test(length) ? Number(length) : 0;
    if (response.status !== 200 || !md5 || contentType !== resource.mime || response.headers.has('content-range')
      || (encoding && encoding !== 'identity') || !size || size > PERSONAL_MEDIA_MAX_FILE_BYTES || !response.body) throw new Error('媒体响应无效。');
    const reader = response.body.getReader();
    const bytes = new Uint8Array(size);
    let received = 0;
    try {
      for (;;) {
        const part = await reader.read();
        if (request.signal.aborted) throw new Error('媒体读取已停止。');
        if (part.done) break;
        if (received + part.value.byteLength > size) throw new Error('媒体超出声明大小。');
        bytes.set(part.value, received);
        received += part.value.byteLength;
      }
    } finally {
      if (received !== size || request.signal.aborted) void reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    if (received !== size || !hasImageSignature(bytes, resource.mime) || (resource.kind === 'gif' && !completeGif(bytes))) throw new Error('媒体文件损坏。');
    return { bytes, md5 };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
    void response?.body?.cancel().catch(() => undefined);
  }
}
