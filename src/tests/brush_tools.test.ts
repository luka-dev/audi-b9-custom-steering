import { describe, expect, it } from 'vitest';
import {
  applySculptDelta,
  buildSculptFootprint,
  cividisColor,
  computeRampRect,
  computeSmoothBrush,
  effortInk,
  effortWeight,
  isCellLocked,
} from '../core/brushTools';
import { loadStockWorkspace } from '../core/packageService';
import { parse7102, writeCurveCellsBatch, writeCurveCellY } from '../core/mapCodec';
import { verifyTrailerCrc32 } from '../core/crc32';
import { clampSafeCurveCell, SAFE_LIMITS } from '../core/safetyLimits';
import type { CurveRow } from '../core/types';

function makeRows(vals: number[][], startOffset = 0x1224): CurveRow[] {
  return vals.map((y, band) => ({
    rowIndex: band * 3,
    speedBand: band,
    mode: 0,
    speedKmh: band * 30,
    offset: startOffset + band * 0x2c,
    count: y.length,
    pad: 0,
    x: y.map((_, i) => i * 100),
    y: [...y],
  }));
}

describe('brushTools', () => {
  it('locks curve14 X0 and curve10 speed band 0 (matching clampSafeCurveCell)', () => {
    for (const layer of ['curve14', 'curve10'] as const) {
      for (let b = 0; b < 8; b++) {
        for (let p = 0; p < 10; p++) {
          const locked = isCellLocked(layer, b, p);
          const clamped = clampSafeCurveCell(layer, b, p, 500);
          expect(locked).toBe(clamped === 0);
        }
      }
    }
  });

  it('sculpts center cell with radial falloff, supports feather 0/2, corner, clamps, and curve10 locks', () => {
    const rows = makeRows([
      [0, 1000, 1000, 1000],
      [0, 1000, 1000, 1000],
      [0, 1000, 1000, 1000],
    ]);
    // feather 0 -> only center cell
    const fp0 = buildSculptFootprint(rows, 1, 1, 0, 'curve14');
    expect(fp0).toHaveLength(1);
    expect(applySculptDelta(fp0, 200, 'curve14')[0].value).toBe(1200);

    // feather 1 -> skips locked X0 on curve14
    const fp1 = buildSculptFootprint(rows, 1, 1, 1, 'curve14');
    expect(fp1.some((n) => n.pointIdx === 0)).toBe(false);
    const edits = applySculptDelta(fp1, 200, 'curve14');
    expect(edits.find((e) => e.rowIndex === 3 && e.pointIndex === 1)?.value).toBe(1200);
    expect(edits.find((e) => e.rowIndex === 3 && e.pointIndex === 2)?.value).toBe(1100);

    // feather 2 + clamp to 0 and hardClampQ10
    const fp2 = buildSculptFootprint(rows, 0, 1, 2, 'curve14');
    expect(fp2.some((n) => n.pointIdx === 0)).toBe(false);
    expect(applySculptDelta(fp2, -99999, 'curve14').every((e) => e.value === 0)).toBe(true);
    expect(
      applySculptDelta(fp2, 99999, 'curve14').every(
        (e) => e.value <= SAFE_LIMITS.curve14.hardClampQ10,
      ),
    ).toBe(true);

    // curve10 skips band 0
    const c10Rows = makeRows(
      [
        [0, 0, 0],
        [500, 1000, 1500],
      ],
      0x0690,
    );
    const fpC10 = buildSculptFootprint(c10Rows, 1, 1, 1, 'curve10');
    expect(fpC10.some((n) => n.band === 0)).toBe(false);
    expect(
      applySculptDelta(fpC10, 99999, 'curve10').every(
        (e) => e.value <= SAFE_LIMITS.curve10.hardMaxQ10,
      ),
    ).toBe(true);
  });

  it('smooth brush supports torque/speed/both, strength=0, and excludes locked neighbors', () => {
    const rows = makeRows([
      [0, 1000, 1000, 1000],
      [0, 1000, 2000, 1000],
      [0, 1000, 1000, 1000],
    ]);
    expect(computeSmoothBrush(rows, 1, 2, 0, 0, 'both', 'curve14')).toEqual([]);
    expect(computeSmoothBrush(rows, 1, 2, 0, 0.5, 'both', 'curve14')[0].value).toBe(1500);
    expect(computeSmoothBrush(rows, 1, 2, 0, 0.5, 'torque', 'curve14')[0].value).toBe(1500);
    expect(computeSmoothBrush(rows, 1, 2, 0, 0.5, 'speed', 'curve14')[0].value).toBe(1500);

    // At (1, 1) adjacent to locked X0 (value 0): locked 0 MUST be excluded from torque average.
    const spikeNearLock = makeRows([
      [0, 2000, 1000],
      [0, 2000, 1000],
      [0, 2000, 1000],
    ]);
    const torqueOnly = computeSmoothBrush(spikeNearLock, 1, 1, 0, 1.0, 'torque', 'curve14');
    // Only unlocked torque neighbor is (1, 2) = 1000 (not 0!), so full blend gives 1000.
    expect(torqueOnly[0].value).toBe(1000);
  });

  it('ramp creates forward, reversed, diagonal gradients and refuses locked endpoints', () => {
    const rows = makeRows([
      [0, 1000, 1000, 2000],
      [0, 1000, 1500, 3000],
    ]);
    // Forward
    expect(computeRampRect(rows, 0, 1, 0, 3, 'curve14').map((e) => e.value)).toEqual([
      1000, 1500, 2000,
    ]);
    // Reversed
    expect(computeRampRect(rows, 0, 3, 0, 1, 'curve14').map((e) => e.value)).toEqual([
      1000, 1500, 2000,
    ]);
    // Diagonal
    const diag = computeRampRect(rows, 0, 1, 1, 3, 'curve14');
    expect(diag.find((e) => e.rowIndex === 0 && e.pointIndex === 1)?.value).toBe(1000);
    expect(diag.find((e) => e.rowIndex === 3 && e.pointIndex === 3)?.value).toBe(3000);
    // Zero-length
    expect(computeRampRect(rows, 0, 1, 0, 1, 'curve14')).toEqual([]);
    // Locked endpoint refused (H4)
    expect(computeRampRect(rows, 0, 0, 0, 3, 'curve14')).toEqual([]);
    expect(computeRampRect(rows, 0, 3, 0, 0, 'curve14')).toEqual([]);
    expect(computeRampRect(rows, 0, 1, 1, 2, 'curve10')).toEqual([]);

    // Non-uniform X breakpoints interpolate by real X distance, not column index
    const nonUniform: CurveRow[] = [
      {
        rowIndex: 0,
        speedBand: 0,
        mode: 0,
        speedKmh: 0,
        offset: 0x1224,
        count: 4,
        pad: 0,
        x: [0, 100, 200, 500], // X2 is 25% of [100..500], NOT 50%!
        y: [0, 1000, 0, 2000],
      },
    ];
    expect(computeRampRect(nonUniform, 0, 1, 0, 3, 'curve14').map((e) => e.value)).toEqual([
      1000, 1250, 2000,
    ]);
  });

  it('computes cividis palette and ink contrast properly', () => {
    const wLight = effortWeight(5000, 5600);
    const wHeavy = effortWeight(150, 5600);
    expect(wHeavy).toBeGreaterThan(wLight);
    expect(effortInk(wLight)).toBe('#f4f4f5');
    expect(effortInk(wHeavy)).toBe('#18181b');
    expect(cividisColor(wHeavy)).toMatch(/^rgb\(\d+, \d+, \d+\)$/);
  });

  it('writeCurveCellsBatch handles no-op, hardMaxY clamp, error paths, curve10, and matches sequential writes', () => {
    const ws = loadStockWorkspace('a5_0853');
    const before = parse7102(ws.baseBlock7102);
    const row = before.curve14.find((r) => r.mode === 0 && r.speedBand === 1)!;

    // No-op returns identical reference
    expect(writeCurveCellsBatch(ws.baseBlock7102, 'curve14', [])).toBe(ws.baseBlock7102);
    expect(
      writeCurveCellsBatch(ws.baseBlock7102, 'curve14', [
        { rowIndex: row.rowIndex, pointIndex: 2, value: row.y[2] },
      ]),
    ).toBe(ws.baseBlock7102);

    // Equivalence with sequential writeCurveCellY + valid CRC32
    const edits = [
      { rowIndex: row.rowIndex, pointIndex: 2, value: row.y[2] + 123 },
      { rowIndex: row.rowIndex, pointIndex: 3, value: 99999 }, // clamped to hardMaxY
    ];
    const batchOut = writeCurveCellsBatch(ws.baseBlock7102, 'curve14', edits);
    let seqOut = writeCurveCellY(ws.baseBlock7102, 'curve14', row.rowIndex, 2, row.y[2] + 123);
    seqOut = writeCurveCellY(seqOut, 'curve14', row.rowIndex, 3, 99999);
    expect(Array.from(batchOut)).toEqual(Array.from(seqOut));
    expect(verifyTrailerCrc32(batchOut).valid).toBe(true);

    // curve10 write
    const c10Row = before.curve10.find((r) => r.mode === 0 && r.speedBand === 2)!;
    const c10Out = writeCurveCellsBatch(ws.baseBlock7102, 'curve10', [
      { rowIndex: c10Row.rowIndex, pointIndex: 3, value: c10Row.y[3] + 50 },
    ]);
    expect(parse7102(c10Out).curve10.find((r) => r.rowIndex === c10Row.rowIndex)!.y[3]).toBe(
      c10Row.y[3] + 50,
    );
    expect(verifyTrailerCrc32(c10Out).valid).toBe(true);

    // Error paths
    expect(() =>
      writeCurveCellsBatch(new Uint8Array(16), 'curve14', []),
    ).toThrow(/Invalid 7102 size/);
    expect(() =>
      writeCurveCellsBatch(ws.baseBlock7102, 'curve14', [
        { rowIndex: 99, pointIndex: 1, value: 100 },
      ]),
    ).toThrow(/out of bounds/);
    expect(() =>
      writeCurveCellsBatch(ws.baseBlock7102, 'curve14', [
        { rowIndex: 0, pointIndex: 99, value: 100 },
      ]),
    ).toThrow(/out of bounds/);
    expect(() =>
      writeCurveCellsBatch(ws.baseBlock7102, 'curve14', [
        { rowIndex: 0, pointIndex: 1, value: Number.NaN },
      ]),
    ).toThrow(/non-finite/);
  });
});
