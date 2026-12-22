import { deflateSync, inflateSync } from 'node:zlib';

/**
 * Keeps the top rows of a PNG. Rows only refer to the row above them, so the rest can be cut off without
 * decoding any pixels. Returns null if the image is not a plain PNG of this width with enough rows.
 */
export function cropPng(png: Buffer, width: number, height: number): Buffer | null {
  if (png.length < 33 || png.toString('latin1', 1, 4) !== 'PNG') return null;
  const header = Buffer.from(png.subarray(16, 29));
  const [bitDepth, colorType, interlace] = [header[8]!, header[9]!, header[12]!];
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (header.readUInt32BE(0) !== width || header.readUInt32BE(4) < height || !channels || interlace) return null;

  const data: Buffer[] = [];
  for (let at = 8; at + 12 <= png.length; at += 12 + png.readUInt32BE(at)) {
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') data.push(png.subarray(at + 8, at + 8 + png.readUInt32BE(at)));
  }
  const rows = inflateSync(Buffer.concat(data));
  // Every row starts with one byte that names its filter.
  const size = (1 + Math.ceil((width * channels * bitDepth) / 8)) * height;
  if (rows.length < size) return null;
  header.writeUInt32BE(height, 4);
  return Buffer.concat([png.subarray(0, 8), chunk('IHDR', header), chunk('IDAT', deflateSync(rows.subarray(0, size), { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export function chunk(type: string, data: Buffer): Buffer {
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const out = Buffer.alloc(body.length + 8);
  out.writeUInt32BE(data.length, 0);
  body.copy(out, 4);
  out.writeUInt32BE(crc32(body), body.length + 4);
  return out;
}

function crc32(data: Buffer): number {
  let crc = ~0;
  for (const byte of data) {
    crc ^= byte;
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}
