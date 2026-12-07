import * as zlib from 'node:zlib';

// Decode only bytes already received from an authorized delivery endpoint.
export function decodeAudioPayload(data, limit = 4 * 1024 * 1024) {
  if (!Buffer.isBuffer(data) || !data.length || data.length > limit)
    throw new RangeError('Invalid audio payload size');
  let out = data;
  if (data[0] === 0x1f && data[1] === 0x8b) {
    out = zlib.gunzipSync(data, {maxOutputLength: limit});
  } else if (data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd) {
    if (typeof zlib.zstdDecompressSync !== 'function') throw new Error('Zstandard unavailable');
    out = zlib.zstdDecompressSync(data, {
      maxOutputLength: limit,
      params: {[zlib.constants.ZSTD_d_windowLogMax]: 23}
    });
  }
  if (!out.length || out.length > limit) throw new RangeError('Invalid decoded size');
  return out;
}
