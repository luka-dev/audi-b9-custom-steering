/**
 * VAG Method A0 (LZSS10, 10-bit disp, 6-bit count) codec matching ZF EPS 8W0909144.
 * Reference decoder: PowerStearing/odx_extract.py:
 *   flag == 0: literal byte
 *   flag == 1: uint16 BE sh; count = sh >> 10 (0..63), disp = sh & 0x3FF (1..1023)
 */

const MAX_DISP = 0x3ff; // 1023
const MAX_COUNT = 0x3f; // 63
const MIN_MATCH = 3;

export function decompressLzss10(compressed: Uint8Array, uncompressedSize: number): Uint8Array {
  const out = new Uint8Array(uncompressedSize);
  let outPos = 0;
  let inPos = 0;

  while (outPos < uncompressedSize) {
    if (inPos >= compressed.length) {
      throw new Error(`LZSS10 truncated at input ${inPos}, output ${outPos}/${uncompressedSize}`);
    }
    const flags = compressed[inPos++];
    for (let bit = 7; bit >= 0 && outPos < uncompressedSize; bit--) {
      if ((flags & (1 << bit)) === 0) {
        if (inPos >= compressed.length) {
          throw new Error(`LZSS10 truncated literal at ${inPos}`);
        }
        out[outPos++] = compressed[inPos++];
      } else {
        if (inPos + 1 >= compressed.length) {
          throw new Error(`LZSS10 truncated match at ${inPos}`);
        }
        const sh = (compressed[inPos] << 8) | compressed[inPos + 1];
        inPos += 2;
        const count = sh >>> 10;
        const disp = sh & MAX_DISP;
        if (count < MIN_MATCH || disp === 0 || disp > outPos || count > disp) {
          throw new Error(
            `LZSS10 strict violation count=${count} disp=${disp} at outPos=${outPos}`,
          );
        }
        if (outPos + count > uncompressedSize) {
          throw new Error(
            `LZSS10 output overflow count=${count} at outPos=${outPos}/${uncompressedSize}`,
          );
        }
        for (let k = 0; k < count; k++) {
          out[outPos] = out[outPos - disp];
          outPos++;
        }
      }
    }
  }

  if (inPos !== compressed.length) {
    throw new Error(`LZSS10 trailing input bytes: consumed ${inPos}/${compressed.length}`);
  }

  return out;
}

export function compressLzss10(raw: Uint8Array): Uint8Array {
  const n = raw.length;
  const out: number[] = [];
  let pos = 0;

  while (pos < n) {
    const flagIdx = out.length;
    out.push(0);
    let flags = 0;

    for (let bit = 7; bit >= 0 && pos < n; bit--) {
      let bestLen = 0;
      let bestDisp = 0;
      const maxSearchDisp = Math.min(pos, MAX_DISP);
      const maxMatchLen = Math.min(MAX_COUNT, n - pos);

      if (maxMatchLen >= MIN_MATCH && maxSearchDisp >= MIN_MATCH) {
        // Strict non-overlapping LZSS10 matching OEM AUDI/VW 7101/7102 streams:
        // never emit self-overlapping RLE matches (disp < len) or pre-fill references (disp > pos).
        for (let disp = MIN_MATCH; disp <= maxSearchDisp; disp++) {
          const limit = Math.min(maxMatchLen, disp);
          if (limit <= bestLen) continue;
          let len = 0;
          const srcBase = pos - disp;
          while (len < limit && raw[srcBase + len] === raw[pos + len]) {
            len++;
          }
          if (len >= MIN_MATCH && len > bestLen) {
            bestLen = len;
            bestDisp = disp;
            if (bestLen === maxMatchLen) break;
          }
        }
      }

      if (bestLen >= MIN_MATCH) {
        flags |= 1 << bit;
        const token = ((bestLen & MAX_COUNT) << 10) | (bestDisp & MAX_DISP);
        out.push((token >>> 8) & 0xff, token & 0xff);
        pos += bestLen;
      } else {
        out.push(raw[pos++]);
      }
    }

    out[flagIdx] = flags;
  }

  return new Uint8Array(out);
}
