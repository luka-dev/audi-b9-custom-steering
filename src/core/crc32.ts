const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

/** Standard IEEE 802.3 CRC-32 matching zlib.crc32 and VAG ODX/block trailers. */
export function crc32(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i++) {
    crc = CRC32_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function formatHex32(value: number): string {
  return (value >>> 0).toString(16).toUpperCase().padStart(8, '0');
}

export function formatHex16(value: number): string {
  return (value & 0xffff).toString(16).toUpperCase().padStart(4, '0');
}

export function readU16LE(buf: Uint8Array, offset: number): number {
  return (buf[offset] | (buf[offset + 1] << 8)) >>> 0;
}

export function writeU16LE(buf: Uint8Array, offset: number, val: number): void {
  const v = Math.max(0, Math.min(0xffff, Math.round(val)));
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
}

export function readU32LE(buf: Uint8Array, offset: number): number {
  return (
    (buf[offset] |
      (buf[offset + 1] << 8) |
      (buf[offset + 2] << 16) |
      (buf[offset + 3] << 24)) >>>
    0
  );
}

export function writeU32LE(buf: Uint8Array, offset: number, val: number): void {
  const v = val >>> 0;
  buf[offset] = v & 0xff;
  buf[offset + 1] = (v >>> 8) & 0xff;
  buf[offset + 2] = (v >>> 16) & 0xff;
  buf[offset + 3] = (v >>> 24) & 0xff;
}

export function readF32LE(buf: Uint8Array, offset: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 4);
  return view.getFloat32(0, true);
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(bin);
}

export function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9A-Fa-f]/g, '');
  if (clean.length % 2 !== 0) {
    throw new Error(`Invalid hex length: ${clean.length}`);
  }
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function bytesToHex(bytes: Uint8Array, upper = true): string {
  const out: string[] = new Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) {
    const h = bytes[i].toString(16).padStart(2, '0');
    out[i] = upper ? h.toUpperCase() : h;
  }
  return out.join('');
}

/** Recomputes internal 8KB block CRC-32 stored in the last 4 bytes [len-4..len). */
export function withRecalculatedTrailerCrc32(block: Uint8Array): Uint8Array {
  if (block.length < 16) {
    throw new Error(`Block too small (${block.length} B) for trailer CRC-32`);
  }
  const copy = new Uint8Array(block);
  const computed = crc32(copy.subarray(0, copy.length - 4));
  writeU32LE(copy, copy.length - 4, computed);
  return copy;
}

export function verifyTrailerCrc32(block: Uint8Array): {
  stored: number;
  computed: number;
  valid: boolean;
} {
  if (block.length < 16) {
    return { stored: 0, computed: 0, valid: false };
  }
  const stored = readU32LE(block, block.length - 4);
  const computed = crc32(block.subarray(0, block.length - 4));
  return { stored, computed, valid: stored === computed };
}

/** Piecewise-linear interpolation matching ECU curve lookup (clamped outside endpoint range). */
export function interpPiecewiseLinear(xArr: number[], yArr: number[], xQuery: number): number {
  const n = xArr.length;
  if (n === 0) return 0;
  if (xQuery <= xArr[0]) return yArr[0];
  if (xQuery >= xArr[n - 1]) return yArr[n - 1];
  for (let i = 0; i < n - 1; i++) {
    const x0 = xArr[i];
    const x1 = xArr[i + 1];
    if (xQuery <= x1) {
      if (xQuery === x0) return yArr[i];
      if (xQuery === x1 || x1 === x0) return yArr[i + 1];
      const t = (xQuery - x0) / (x1 - x0);
      return Math.round(yArr[i] + (yArr[i + 1] - yArr[i]) * t);
    }
  }
  return yArr[n - 1];
}
