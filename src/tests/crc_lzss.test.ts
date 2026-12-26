import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadStockWorkspace } from '../core/packageService';
import { crc32, verifyTrailerCrc32, withRecalculatedTrailerCrc32 } from '../core/crc32';
import { compressLzss10, decompressLzss10 } from '../core/lzss10';

const dsRoot = join(process.cwd(), 'datasets');
const s4BinPath = join(dsRoot, 'decoded_bins/X0411/B9_S4_8W0_0842_7102_TOEM.bin');
const a5BinPath = join(dsRoot, 'decoded_bins/X0411/B9_A5_8W2_0853_7102_TOEM.bin');

describe('CRC-32 and LZSS10 codecs', () => {
  it.skipIf(!existsSync(s4BinPath))('verifies IEEE CRC-32 against known stock 7102 trailers', () => {
    const raw = new Uint8Array(readFileSync(s4BinPath));
    const check = verifyTrailerCrc32(raw);
    expect(check.valid).toBe(true);
    expect(check.stored).toBe(0x3307a71c);

    // Mutate one byte -> verifyTrailerCrc32 detects mismatch, recalculation fixes it
    const mutated = new Uint8Array(raw);
    mutated[0x1224 + 30] ^= 0x01;
    expect(verifyTrailerCrc32(mutated).valid).toBe(false);

    const fixed = withRecalculatedTrailerCrc32(mutated);
    expect(verifyTrailerCrc32(fixed).valid).toBe(true);
    expect(crc32(fixed.subarray(0, 8188))).toBe(verifyTrailerCrc32(fixed).stored);
  });

  it('compresses and decompresses bundled 8192B 7102 blocks losslessly via strict non-overlapping LZSS10', () => {
    const raw = existsSync(a5BinPath)
      ? new Uint8Array(readFileSync(a5BinPath))
      : loadStockWorkspace('a5_0853').baseBlock7102;
    const compressed = compressLzss10(raw);
    expect(compressed.length).toBe(4753);
    expect(compressed.length).toBeLessThan(raw.length);
    const restored = decompressLzss10(compressed, raw.length);
    expect(restored).toEqual(raw);

    // Audit every token in compressed stream: strict LZSS (no disp < count overlap, no disp > outPos prefill, no tail bytes)
    const auditStrict = (stream: Uint8Array, expectedLen: number) => {
      let i = 0;
      let outPos = 0;
      while (outPos < expectedLen) {
        const flags = stream[i++];
        for (let bit = 7; bit >= 0 && outPos < expectedLen; bit--) {
          if ((flags & (1 << bit)) === 0) {
            i++;
            outPos++;
          } else {
            const sh = (stream[i] << 8) | stream[i + 1];
            i += 2;
            const count = sh >>> 10;
            const disp = sh & 0x3ff;
            expect(count).toBeGreaterThanOrEqual(3);
            expect(disp).toBeGreaterThanOrEqual(count);
            expect(disp).toBeLessThanOrEqual(outPos);
            outPos += count;
          }
        }
      }
      expect(i).toBe(stream.length);
    };

    auditStrict(compressed, raw.length);

    // Stress test constant-fill runs (which previously emitted disp=1 self-overlapping RLE tokens)
    const filled = new Uint8Array(256).fill(0xaa);
    const filledComp = compressLzss10(filled);
    expect(decompressLzss10(filledComp, filled.length)).toEqual(filled);
    auditStrict(filledComp, filled.length);

    // Negative decoder checks: reject overlapping disp < count, overlong match, and trailing bytes
    expect(() => decompressLzss10(new Uint8Array([0x40, 0xaa, 0x0c, 0x01]), 4)).toThrow();
    expect(() => decompressLzss10(new Uint8Array([0x10, 0xaa, 0xaa, 0xaa, 0x14, 0x03]), 6)).toThrow();
    expect(() => decompressLzss10(new Uint8Array([0x00, 0x41, 0x42]), 1)).toThrow();
  });
});
