import type { AuthorizedMediaResource, TeachingMediaMime } from './media-cache-types';

const SHA256_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotate(value: number, by: number): number {
  return (value >>> by) | (value << (32 - by));
}

/** 计算 SHA-256。平台只需 TypedArray，Web 和原生不额外依赖密码学桥接。 */
export function sha256Hex(bytes: Uint8Array): string {
  const state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64);
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const block = new Uint8Array(64);
  const tail = new DataView(block.buffer);
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  for (let offset = 0; offset < paddedLength; offset += 64) {
    const complete = offset + 64 <= bytes.length;
    if (!complete) {
      block.fill(0);
      block.set(bytes.subarray(offset, offset + 64));
      if (offset <= bytes.length && bytes.length < offset + 64) block[bytes.length - offset] = 0x80;
      if (offset + 64 === paddedLength) {
        tail.setUint32(56, Math.floor(bytes.length / 0x2000_0000));
        tail.setUint32(60, bytes.length * 8);
      }
    }
    for (let index = 0; index < 16; index += 1) words[index] = complete ? data.getUint32(offset + index * 4) : tail.getUint32(index * 4);
    for (let index = 16; index < words.length; index += 1) {
      const prior = words[index - 15]!;
      const recent = words[index - 2]!;
      const low = rotate(prior, 7) ^ rotate(prior, 18) ^ (prior >>> 3);
      const high = rotate(recent, 17) ^ rotate(recent, 19) ^ (recent >>> 10);
      words[index] = words[index - 16]! + low + words[index - 7]! + high;
    }
    // a 到 h 是 SHA-256 规范定义的八个工作字。
    let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!;
    let e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!;
    for (let index = 0; index < words.length; index += 1) {
      const high = rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25);
      const choose = (e & f) ^ (~e & g);
      const first = (h + high + choose + SHA256_CONSTANTS[index]! + words[index]!) >>> 0;
      const low = rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22);
      const majority = (a & b) ^ (a & c) ^ (b & c);
      h = g;
      g = f;
      f = e;
      e = (d + first) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (first + low + majority) >>> 0;
    }
    state[0] = state[0]! + a;
    state[1] = state[1]! + b;
    state[2] = state[2]! + c;
    state[3] = state[3]! + d;
    state[4] = state[4]! + e;
    state[5] = state[5]! + f;
    state[6] = state[6]! + g;
    state[7] = state[7]! + h;
  }
  return Array.from(state, (word) => word.toString(16).padStart(8, '0')).join('');
}

function startsWith(bytes: Uint8Array, header: readonly number[], at = 0): boolean {
  return header.every((byte, index) => bytes[index + at] === byte);
}

export function hasImageSignature(bytes: Uint8Array, mime: TeachingMediaMime): boolean {
  switch (mime) {
    case 'image/png': return startsWith(bytes, [137, 80, 78, 71, 13, 10, 26, 10]);
    case 'image/jpeg': return startsWith(bytes, [0xff, 0xd8, 0xff]) && startsWith(bytes, [0xff, 0xd9], bytes.length - 2);
    case 'image/webp': return startsWith(bytes, [82, 73, 70, 70]) && startsWith(bytes, [87, 69, 66, 80], 8);
    case 'image/gif': return startsWith(bytes, [71, 73, 70, 56]) && (bytes[4] === 55 || bytes[4] === 57)
      && bytes[5] === 97 && bytes.at(-1) === 0x3b;
    default: return false;
  }
}

export function validateMediaCacheBytes(resource: AuthorizedMediaResource, bytes: Uint8Array): boolean {
  return bytes.length === resource.bytes && hasImageSignature(bytes, resource.mimeType) && sha256Hex(bytes) === resource.sha256;
}
