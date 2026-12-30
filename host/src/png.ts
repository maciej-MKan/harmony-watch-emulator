import { deflateSync, crc32 } from 'node:zlib';

function chunk(type: string, data: Buffer): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, 'latin1');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Zapisuje bufor BGRA jako PNG. Przy `corner` piksele poza szkłem są przezroczyste. */
export function encodePng(bgra: Uint8Array, width: number, height: number, corner = 0): Buffer {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    let o = y * (width * 4 + 1) + 1;
    for (let x = 0; x < width; x++, o += 4) {
      const i = (y * width + x) * 4;
      raw[o] = bgra[i + 2]; raw[o + 1] = bgra[i + 1]; raw[o + 2] = bgra[i];
      const dx = Math.max(corner - x - 0.5, x + 0.5 - (width - corner), 0);
      const dy = Math.max(corner - y - 0.5, y + 0.5 - (height - corner), 0);
      raw[o + 3] = corner ? Math.round(255 * Math.min(1, Math.max(0, corner - Math.hypot(dx, dy) + 0.5))) : 255;
    }
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 6;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]),
    chunk('IHDR', head), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
