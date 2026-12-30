/**
 * Kontener BIN tworzony przez haptobin_tool.jar: 0xBE, nazwa pakietu, a potem rekordy
 * [u32 dł. nazwy][nazwa][u32 dł. ścieżki][ścieżka][u64 rozmiar][dane], liczby big-endian.
 * Podpisany plik ma za rekordami bloki podpisu zakończone napisem "hw signed app".
 */
export interface BinFile { path: string; data: Uint8Array }

export function isBin(data: Uint8Array): boolean {
  return data.length > 8 && data[0] === 0xbe && data[1] === 0 && data[2] === 0;
}

export function readBin(data: Uint8Array): { bundleName: string; files: BinFile[] } {
  const buf = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (!isBin(buf)) throw new Error('Not a lite wearable BIN package');
  let pos = 1;
  const text = (max: number): string | null => {
    if (pos + 4 > buf.length) return null;
    const len = buf.readUInt32BE(pos);
    if (len > max || pos + 4 + len > buf.length) return null;
    pos += 4 + len;
    return buf.toString('utf8', pos - len, pos);
  };
  const bundleName = text(255);
  if (!bundleName) throw new Error('Damaged BIN header');
  const files: BinFile[] = [];
  while (pos < buf.length) {
    const start = pos;
    const name = text(255);
    const dir = name ? text(1024) : null;
    if (!name || dir === null || pos + 8 > buf.length) { pos = start; break; }
    const size = Number(buf.readBigUInt64BE(pos));
    if (pos + 8 + size > buf.length) { pos = start; break; }
    pos += 8;
    files.push({ path: `${dir}/${name}`.replace(/^\/+/, ''), data: buf.subarray(pos, pos + size) });
    pos += size;
  }
  const signed = buf.includes('signed app', Math.max(0, buf.length - 64), 'latin1');
  if (!files.some((f) => f.path === 'config.json') || (pos < buf.length && !signed)) {
    throw new Error('Damaged BIN package: unexpected data after the last file');
  }
  return { bundleName, files };
}

/** Odwrotność readBin, bez podpisu. Używana w testach i przez `hwemu build --bin`. */
export function writeBin(bundleName: string, files: BinFile[]): Buffer {
  const parts: Buffer[] = [Buffer.from([0xbe])];
  const text = (s: string) => {
    const body = Buffer.from(s), len = Buffer.alloc(4);
    len.writeUInt32BE(body.length);
    parts.push(len, body);
  };
  text(bundleName);
  for (const file of files) {
    const cut = file.path.lastIndexOf('/');
    text(file.path.slice(cut + 1));
    text(cut < 0 ? '' : `/${file.path.slice(0, cut)}`);
    const size = Buffer.alloc(8);
    size.writeBigUInt64BE(BigInt(file.data.length));
    parts.push(size, Buffer.from(file.data));
  }
  return Buffer.concat(parts);
}
