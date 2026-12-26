import { unzlibSync } from 'fflate';
import {
  OEM_XOR_RS4_0851_ZLIB_B64,
  OEM_XOR_RS5_0848_ZLIB_B64,
  OEM_XOR_RS5_0888_ZLIB_B64,
} from '../assets/stock/stockPackages';
import { readChassisFeel } from './chassisFeel';
import { base64ToBytes, interpPiecewiseLinear, readU16LE } from './crc32';
import { parse7102 } from './mapCodec';
import { loadStockWorkspace } from './packageService';
import { readSub3F2D0SpeedScalar } from './safetyLimits';
import type { CurveLayerId, CurveRow, DriveSelectMode, Parsed7102 } from './types';

export type OemReferenceId = 'a5_0853' | 'rs4_0851' | 'rs5_0848' | 'rs5_0888';

export interface OemReferenceMeta {
  id: OemReferenceId;
  label: string;
  shortLabel: string;
  pillLabel: string;
  note: string;
}

export const OEM_REFERENCE_LIST: OemReferenceMeta[] = [
  {
    id: 'a5_0853',
    label: 'A5 / S4 / S5 Stock (0853)',
    shortLabel: 'A/S 0853',
    pillLabel: 'A/S',
    note: 'Clean B9 comfort baseline (0..250 km/h)',
  },
  {
    id: 'rs4_0851',
    label: 'RS4 OEM (0851)',
    shortLabel: 'RS4 0851',
    pillLabel: 'RS4',
    note: 'Same X axes as 0853, curve14 gain 121/128 (-5.5%)',
  },
  {
    id: 'rs5_0848',
    label: 'RS5 OEM (0848)',
    shortLabel: 'RS5 0848',
    pillLabel: 'RS5',
    note: 'Shifted X axes, halved damping & curve10 high-input drop',
  },
  {
    id: 'rs5_0888',
    label: 'RS5 MY24 OEM (0888)',
    shortLabel: 'RS5 0888',
    pillLabel: 'MY24',
    note: '0..300 km/h speed grid & MY24 curve10 droop',
  },
];

const cachedBytes: Partial<Record<OemReferenceId, Uint8Array>> = {};
const cachedParsed: Partial<Record<OemReferenceId, Parsed7102>> = {};

const XOR_DELTAS: Partial<Record<OemReferenceId, string>> = {
  rs4_0851: OEM_XOR_RS4_0851_ZLIB_B64,
  rs5_0848: OEM_XOR_RS5_0848_ZLIB_B64,
  rs5_0888: OEM_XOR_RS5_0888_ZLIB_B64,
};

/** Returns exact 8192-byte OEM reference 7102 payload for read-only visualization/compare. */
export function getOemReference7102(id: OemReferenceId): Uint8Array {
  const hit = cachedBytes[id];
  if (hit) return hit;

  const base = loadStockWorkspace('a5_0853').baseBlock7102;
  if (id === 'a5_0853') {
    cachedBytes[id] = base;
    return base;
  }

  const deltaB64 = XOR_DELTAS[id];
  if (!deltaB64) {
    throw new Error(`Unknown OEM reference id: ${id}`);
  }
  const xorBytes = unzlibSync(base64ToBytes(deltaB64));
  const out = new Uint8Array(base.length);
  for (let i = 0; i < base.length; i++) {
    out[i] = base[i] ^ xorBytes[i];
  }
  cachedBytes[id] = out;
  return out;
}

/** Returns parsed OEM reference 7102 (cached). */
export function getOemReferenceParsed(id: OemReferenceId): Parsed7102 {
  const hit = cachedParsed[id];
  if (hit) return hit;
  const parsed = parse7102(getOemReference7102(id));
  cachedParsed[id] = parsed;
  return parsed;
}

export interface SampledCurveResult {
  values: number[];
  interpolated: boolean[];
  outOfDomain: boolean[];
  minStoredSpeedKmh: number;
  maxStoredSpeedKmh: number;
  effectiveScale: number;
}

/**
 * Returns sorted union of native X breakpoints from bracketing speed rows of both curves
 * (plus any baseline ticks) so visualization never skips native corners/peaks.
 */
export function getSamplingXUnion(
  parsedA: Parsed7102,
  parsedB: Parsed7102,
  layerId: CurveLayerId,
  mode: DriveSelectMode,
  speedKmh: number,
  extraX: number[] = [],
): number[] {
  const collect = (parsed: Parsed7102, set: Set<number>) => {
    const rows = (layerId === 'curve14' ? parsed.curve14 : parsed.curve10)
      .filter((r) => r.mode === mode)
      .sort((a, b) => a.speedKmh - b.speedKmh);
    if (rows.length === 0) return;
    const clamped = Math.max(rows[0].speedKmh, Math.min(rows[rows.length - 1].speedKmh, speedKmh));
    let lo = 0;
    let hi = rows.length - 1;
    for (let i = 0; i < rows.length; i++) {
      if (rows[i].speedKmh <= clamped) lo = i;
      if (rows[i].speedKmh >= clamped) {
        hi = i;
        break;
      }
    }
    for (const x of rows[lo].x) set.add(x);
    for (const x of rows[hi].x) set.add(x);
  };
  const set = new Set<number>(extraX);
  collect(parsedA, set);
  collect(parsedB, set);
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Evaluates a layer (curve14 or curve10) at an exact physical `speedKmh` and arbitrary `xInputs`
 * by piecewise-linearly interpolating each bracketing speed row along its own X-axis, then
 * interpolating across the dataset's own speed axis (handling 0848 X shifts and 0888 0..300 km/h).
 */
export function sampleLayerAtSpeedAndInputs(
  parsed: Parsed7102,
  layerId: CurveLayerId,
  mode: DriveSelectMode,
  speedKmh: number,
  xInputs: number[],
  options: {
    applyModeGain?: boolean;
    applySpeedScalar?: boolean;
  } = {},
): SampledCurveResult {
  const { applyModeGain = true, applySpeedScalar = false } = options;
  const rows: CurveRow[] = (layerId === 'curve14' ? parsed.curve14 : parsed.curve10)
    .filter((r) => r.mode === mode)
    .sort((a, b) => a.speedKmh - b.speedKmh);

  const speeds = rows.map((r) => r.speedKmh);
  const minSpeed = speeds[0] ?? 0;
  const maxSpeed = speeds[speeds.length - 1] ?? 250;
  const clampedSpeed = Math.max(minSpeed, Math.min(maxSpeed, speedKmh));

  let loIdx = 0;
  let hiIdx = rows.length - 1;
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].speedKmh <= clampedSpeed) loIdx = i;
    if (rows[i].speedKmh >= clampedSpeed) {
      hiIdx = i;
      break;
    }
  }
  const loRow = rows[loIdx];
  const hiRow = rows[hiIdx];
  const speedSpan = hiRow.speedKmh - loRow.speedKmh;
  const tSpeed = speedSpan > 0 ? (clampedSpeed - loRow.speedKmh) / speedSpan : 0;

  const gainScale = applyModeGain ? parsed.modeGains[layerId][mode] / 128 : 1;
  const speedScalar =
    applySpeedScalar && layerId === 'curve14'
      ? readSub3F2D0SpeedScalar(parsed.bytes, clampedSpeed)
      : 1;
  // Firmware J0411:
  // - curve14 (sub_3EDCC): 0x02CE modeGain scales X input torsion torque BEFORE lookup;
  //   at warm operating temp (>=+20..23°C), sub_3F2D0's 0x0DD8=0 & 0x0DB4=1024 => Y scalar = 1.0x
  //   (0x0DE4 applySpeedScalar only applies during <20°C cold-grease compensation)
  // - curve10 (sub_3E428): 0x02CB modeGain scales Y target return rate AFTER angle lookup
  const effectiveScale = layerId === 'curve14' ? speedScalar : gainScale;

  const values: number[] = [];
  const interpolated: boolean[] = [];
  const outOfDomain: boolean[] = [];

  for (const xTarget of xInputs) {
    const loXMin = loRow.x[0] ?? 0;
    const loXMax = loRow.x[loRow.x.length - 1] ?? 0;
    const hiXMin = hiRow.x[0] ?? 0;
    const hiXMax = hiRow.x[hiRow.x.length - 1] ?? 0;

    const isOutSpeed = speedKmh < minSpeed || speedKmh > maxSpeed;
    const isOutX =
      xTarget < loXMin ||
      xTarget > loXMax ||
      (loIdx !== hiIdx && (xTarget < hiXMin || xTarget > hiXMax));
    outOfDomain.push(isOutSpeed || isOutX);

    const exactSpeedHit = loIdx === hiIdx && Math.abs(speedKmh - loRow.speedKmh) < 0.05;
    const exactXHit = exactSpeedHit && loRow.x.some((kx) => Math.abs(kx - xTarget) < 0.5);
    interpolated.push(!exactXHit);

    const xLookup = layerId === 'curve14' ? xTarget * gainScale : xTarget;
    const yLo = interpPiecewiseLinear(loRow.x, loRow.y, xLookup);
    const yHi = loIdx === hiIdx ? yLo : interpPiecewiseLinear(hiRow.x, hiRow.y, xLookup);
    const yInterp = yLo + (yHi - yLo) * tSpeed;
    values.push(Math.round(yInterp * effectiveScale));
  }

  return {
    values,
    interpolated,
    outOfDomain,
    minStoredSpeedKmh: minSpeed,
    maxStoredSpeedKmh: maxSpeed,
    effectiveScale,
  };
}

function readCompactTable(
  bytes: Uint8Array,
  startOffset: number,
  maxPoints: number,
): { x: number[]; y: number[] } {
  const cnt = Math.min(maxPoints, Math.max(2, readU16LE(bytes, startOffset)));
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < cnt; i++) {
    x.push(readU16LE(bytes, startOffset + 2 + i * 2));
    y.push(readU16LE(bytes, startOffset + 2 + cnt * 2 + i * 2));
  }
  return { x, y };
}

export interface ChassisComparisonSnapshot {
  lpfMovingAlpha: number;
  t3At60Kmh: number;
  t3At140Kmh: number;
  t4At600Rate: number;
  r2At70Kmh: number;
  returnStrength: number;
  returnAttack: number;
}

/** Reads physical chassis filter, shared-speed T3/R2 damping/return, and mode scalars from any 7102. */
export function readChassisSnapshot(
  parsed: Parsed7102,
  mode: DriveSelectMode,
): ChassisComparisonSnapshot {
  const feel = readChassisFeel(parsed.bytes);
  const t3 = readCompactTable(parsed.bytes, 0x0b08, 4);
  const t4 = readCompactTable(parsed.bytes, 0x0b1c, 4);
  const r2 = readCompactTable(parsed.bytes, 0x0b4c, 6);
  return {
    lpfMovingAlpha: Number((feel.lpfMovingQ8 / 256).toFixed(2)),
    t3At60Kmh: interpPiecewiseLinear(t3.x, t3.y, 60 * 64),
    t3At140Kmh: interpPiecewiseLinear(t3.x, t3.y, 140 * 64),
    t4At600Rate: interpPiecewiseLinear(t4.x, t4.y, 600),
    r2At70Kmh: interpPiecewiseLinear(r2.x, r2.y, 70 * 64),
    returnStrength: feel.modeReturns[mode].returnStrengthGain,
    returnAttack: feel.modeReturns[mode].returnAttackGain,
  };
}
