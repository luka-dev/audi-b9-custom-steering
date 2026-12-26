import { B9_8W0909144_PROFILE } from './catalog/b9_8w0909144';
import { interpPiecewiseLinear, readU16LE, withRecalculatedTrailerCrc32, writeU16LE } from './crc32';
import type { CurveLayerId, DriveSelectMode, PlatformProfile } from './types';

/**
 * Scales all Y cells in a given layer and mode (optionally filtered to specific speed bands).
 * Never alters X axes or row 0 of curve10 unless includeZeroBand is explicitly true.
 */
export function scaleLayerMode(
  rawBytes: Uint8Array,
  layer: CurveLayerId,
  mode: DriveSelectMode | 'all',
  factor: number,
  options: {
    bands?: number[];
    includeZeroBand?: boolean;
    minFloor?: number;
  } = {},
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  const spec = profile.layers[layer];
  const out = new Uint8Array(rawBytes);
  const startBand = layer === 'curve10' && !options.includeZeroBand ? 1 : 0;

  for (let band = startBand; band < spec.speedBands; band++) {
    if (options.bands && !options.bands.includes(band)) continue;
    for (let m = 0; m < spec.modeCount; m++) {
      if (mode !== 'all' && m !== mode) continue;
      const rowOff = spec.tableOffset + (band * spec.modeCount + m) * spec.strideBytes;
      for (let p = 0; p < spec.pointCount; p++) {
        const yOff = rowOff + 2 + spec.pointCount * 2 + p * 2;
        const cur = readU16LE(out, yOff);
        if (cur === 0) continue;
        let next = Math.round(cur * factor);
        if (options.minFloor !== undefined) {
          next = Math.max(options.minFloor, next);
        }
        next = Math.max(0, Math.min(spec.hardMaxY, next));
        writeU16LE(out, yOff, next);
      }
    }
  }

  return withRecalculatedTrailerCrc32(out);
}

/** Applies a speed-progressive percentage curve across bands 0..7 for a layer and mode. */
export function applyProgressiveSpeedCurve(
  rawBytes: Uint8Array,
  layer: CurveLayerId,
  mode: DriveSelectMode | 'all',
  bandFactors: number[],
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  let out: Uint8Array = new Uint8Array(rawBytes);
  for (let b = 0; b < Math.min(bandFactors.length, profile.layers[layer].speedBands); b++) {
    out = scaleLayerMode(
      out,
      layer,
      mode,
      bandFactors[b],
      { bands: [b], includeZeroBand: layer === 'curve14' },
      profile,
    );
  }
  return withRecalculatedTrailerCrc32(out);
}

export interface ZoneColumnFactors {
  park: number[]; // bands 0..1 (0-15 km/h)
  mid: number[];  // bands 2..4 (21-102 km/h)
  high: number[]; // bands 5..7 (135-250 km/h)
}

export type ColumnFactorSpec = number[] | ZoneColumnFactors;

function resolveColumnFactor(spec: ColumnFactorSpec, band: number, pointIdx: number): number {
  const arr = Array.isArray(spec)
    ? spec
    : band <= 1
      ? spec.park
      : band <= 4
        ? spec.mid
        : spec.high;
  return arr[Math.min(pointIdx, arr.length - 1)] ?? 1.0;
}

/**
 * Shapes Y values relative to `baseStockBytes` using independent multipliers per speed band
 * and per torque/velocity column (supports unified or per-zone park/mid/high columns;
 * p0 stays 0 on curve14, row 0 stays 0 on curve10, and cells respect recommended ceilings).
 */
export function applyTorqueSpeedMatrix(
  currentBytes: Uint8Array,
  baseStockBytes: Uint8Array,
  layer: CurveLayerId,
  mode: DriveSelectMode | 'all',
  bandFactors: number[],
  columnFactors: ColumnFactorSpec,
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  const spec = profile.layers[layer];
  const out = new Uint8Array(currentBytes);
  const startBand = layer === 'curve10' ? 1 : 0;
  const maxSafeCeiling = layer === 'curve10' ? Math.min(spec.maxRecommendedY, 5800) : spec.maxRecommendedY;

  for (let band = startBand; band < spec.speedBands; band++) {
    const bf = bandFactors[Math.min(band, bandFactors.length - 1)] ?? 1.0;
    for (let m = 0; m < spec.modeCount; m++) {
      if (mode !== 'all' && m !== mode) continue;
      const rowOff = spec.tableOffset + (band * spec.modeCount + m) * spec.strideBytes;
      let prevNext = 0;
      let prevBase = 0;
      for (let p = 0; p < spec.pointCount; p++) {
        const yOff = rowOff + 2 + spec.pointCount * 2 + p * 2;
        const baseY = readU16LE(baseStockBytes, yOff);
        if (baseY === 0 || (layer === 'curve14' && p === 0)) {
          writeU16LE(out, yOff, 0);
          prevNext = 0;
          prevBase = baseY;
          continue;
        }
        const cf = resolveColumnFactor(columnFactors, band, p);
        const cap = Math.max(baseY, Math.min(spec.hardMaxY, maxSafeCeiling));
        let next = Math.max(1, Math.min(cap, Math.round(baseY * bf * cf)));
        // Never introduce a new non-monotonic drop where the base curve was non-decreasing
        if (baseY >= prevBase && next < prevNext && prevNext <= cap) {
          next = prevNext;
        }
        writeU16LE(out, yOff, next);
        prevNext = next;
        prevBase = baseY;
      }
    }
  }

  return withRecalculatedTrailerCrc32(out);
}

/**
 * Copies curve14 / curve10 Y values and gains from a donor 7102 slot into `targetMode`,
 * keeping `targetMode`'s fixed X-axis breakpoints locked via piecewise-linear interpolation.
 */
export function copyModeFromDonor(
  targetBytes: Uint8Array,
  donorBytes: Uint8Array,
  targetMode: DriveSelectMode,
  donorMode: DriveSelectMode,
  layer: CurveLayerId | 'both' = 'both',
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  const out = new Uint8Array(targetBytes);
  const layers: CurveLayerId[] = layer === 'both' ? ['curve14', 'curve10'] : [layer];

  for (const l of layers) {
    const spec = profile.layers[l];
    const pts = spec.pointCount;
    for (let band = 0; band < spec.speedBands; band++) {
      const dstOff = spec.tableOffset + (band * spec.modeCount + targetMode) * spec.strideBytes;
      const srcOff = spec.tableOffset + (band * spec.modeCount + donorMode) * spec.strideBytes;

      const dstX: number[] = [];
      const srcX: number[] = [];
      const srcY: number[] = [];
      let sameX = true;
      for (let p = 0; p < pts; p++) {
        const tx = readU16LE(out, dstOff + 2 + p * 2);
        const sx = readU16LE(donorBytes, srcOff + 2 + p * 2);
        const sy = readU16LE(donorBytes, srcOff + 2 + pts * 2 + p * 2);
        dstX.push(tx);
        srcX.push(sx);
        srcY.push(sy);
        if (tx !== sx) sameX = false;
      }

      if (sameX) {
        const yBytesStart = 2 + pts * 2;
        out.set(donorBytes.subarray(srcOff + yBytesStart, srcOff + yBytesStart + pts * 2), dstOff + yBytesStart);
      } else {
        const donorMono = srcY.every((v, idx) => idx === 0 || v >= srcY[idx - 1]);
        let prevY = 0;
        for (let p = 0; p < pts; p++) {
          let nextY =
            l === 'curve14' && p === 0 && srcY[0] === 0
              ? 0
              : interpPiecewiseLinear(srcX, srcY, dstX[p]);
          nextY = Math.max(0, Math.min(spec.hardMaxY, nextY));
          if (donorMono && nextY < prevY) {
            nextY = prevY;
          }
          writeU16LE(out, dstOff + 2 + pts * 2 + p * 2, nextY);
          prevY = nextY;
        }
      }
    }
    out[spec.gainByteOffset + targetMode] = donorBytes[spec.gainByteOffset + donorMode];
  }

  return withRecalculatedTrailerCrc32(out);
}
