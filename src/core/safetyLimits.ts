import { getMasterBase7102Bytes, getOemXorRs50848Bytes } from '../assets/stock/stockPackages';
import { B9_8W0909144_PROFILE } from './catalog/b9_8w0909144';
import { isChassisFeelOffset, readChassisFeel } from './chassisFeel';
import {
  interpPiecewiseLinear,
  readF32LE,
  readU16LE,
  withRecalculatedTrailerCrc32,
  writeU16LE,
} from './crc32';
import { hydrateAsStockFromBoilerplate } from './presets';
import {
  DRIVE_SELECT_LABELS,
  type AsilSafetyWarning,
  type CurveLayerId,
  type DriveSelectMode,
  type Parsed7102,
} from './types';

let cachedCanonicalRs5Bytes: Uint8Array | null = null;

function getCanonicalRs5BytesForSafety(): Uint8Array {
  if (!cachedCanonicalRs5Bytes) {
    const base = hydrateAsStockFromBoilerplate(getMasterBase7102Bytes());
    const xor = getOemXorRs50848Bytes();
    const out = new Uint8Array(base.length);
    for (let i = 0; i < base.length; i++) out[i] = base[i] ^ xor[i];
    cachedCanonicalRs5Bytes = out;
  }
  return cachedCanonicalRs5Bytes;
}

/** Deterministic single-mode RS5 curve10 row resampled onto `stock` speed grid (mirrors copyFullModeWithAxes). */
function matchesResampledRs5Curve10Row(
  editedBytes: Uint8Array,
  stockBytes: Uint8Array,
  rs5Bytes: Uint8Array,
  band: number,
  mode: DriveSelectMode,
): boolean {
  const c10 = B9_8W0909144_PROFILE.layers.curve10;
  const donorSpds = Array.from(
    { length: c10.speedBands },
    (_, b) => readU16LE(rs5Bytes, c10.tableOffset - 16 + b * 2) / 64,
  );
  const targetSpds = Array.from(
    { length: c10.speedBands },
    (_, b) => readU16LE(stockBytes, c10.tableOffset - 16 + b * 2) / 64,
  );
  const tSpd = targetSpds[band];
  let loB = 0;
  let hiB = c10.speedBands - 1;
  for (let b = 0; b < c10.speedBands; b++) {
    if (donorSpds[b] <= tSpd) loB = b;
    if (donorSpds[b] >= tSpd) {
      hiB = b;
      break;
    }
  }
  const loOff = c10.tableOffset + (loB * c10.modeCount + mode) * c10.strideBytes;
  const hiOff = c10.tableOffset + (hiB * c10.modeCount + mode) * c10.strideBytes;
  const dstOff = c10.tableOffset + (band * c10.modeCount + mode) * c10.strideBytes;
  const span = donorSpds[hiB] - donorSpds[loB];
  const frac = span > 0 ? (tSpd - donorSpds[loB]) / span : 0;
  const refOff = frac < 0.5 ? loOff : hiOff;

  // Header + X axis must match bracketing RS5 row
  const xBytes = 2 + c10.pointCount * 2;
  for (let i = 0; i < xBytes; i++) {
    if (editedBytes[dstOff + i] !== rs5Bytes[refOff + i]) return false;
  }
  const loX = Array.from({ length: c10.pointCount }, (_, p) => readU16LE(rs5Bytes, loOff + 2 + p * 2));
  const loY = Array.from({ length: c10.pointCount }, (_, p) =>
    readU16LE(rs5Bytes, loOff + 2 + c10.pointCount * 2 + p * 2),
  );
  const hiX = Array.from({ length: c10.pointCount }, (_, p) => readU16LE(rs5Bytes, hiOff + 2 + p * 2));
  const hiY = Array.from({ length: c10.pointCount }, (_, p) =>
    readU16LE(rs5Bytes, hiOff + 2 + c10.pointCount * 2 + p * 2),
  );
  for (let p = 0; p < c10.pointCount; p++) {
    const xVal = readU16LE(editedBytes, dstOff + 2 + p * 2);
    const y0 = interpPiecewiseLinear(loX, loY, xVal);
    const y1 = loB === hiB ? y0 : interpPiecewiseLinear(hiX, hiY, xVal);
    const expectedY = Math.round(y0 + (y1 - y0) * frac);
    const actualY = readU16LE(editedBytes, dstOff + 2 + c10.pointCount * 2 + p * 2);
    if (actualY !== expectedY) return false;
  }
  return true;
}

function matchesFactoryRs5Row(
  edited: Parsed7102,
  stock: Parsed7102,
  layer: CurveLayerId,
  band: number,
  mode: DriveSelectMode,
): boolean {
  // Unity gain required: gain bumps over RS5 rows must still be evaluated as delta
  if (edited.modeGains[layer][mode] !== 128) return false;
  const rs5 = getCanonicalRs5BytesForSafety();
  const spec = B9_8W0909144_PROFILE.layers[layer];
  const off = spec.tableOffset + (band * spec.modeCount + mode) * spec.strideBytes;
  let exact = true;
  for (let i = 0; i < spec.strideBytes; i++) {
    if (edited.bytes[off + i] !== rs5[off + i]) {
      exact = false;
      break;
    }
  }
  if (exact) return true;
  if (layer === 'curve10') {
    return matchesResampledRs5Curve10Row(edited.bytes, stock.bytes, rs5, band, mode);
  }
  return false;
}

function isKnownEditableOffset(offset: number): boolean {
  const c14 = B9_8W0909144_PROFILE.layers.curve14;
  const c10 = B9_8W0909144_PROFILE.layers.curve10;
  const c14End = c14.tableOffset + c14.speedBands * c14.modeCount * c14.strideBytes;
  const c10End = c10.tableOffset + c10.speedBands * c10.modeCount * c10.strideBytes;
  if (offset >= c14.tableOffset && offset < c14End) return true;
  if (offset >= c10.tableOffset && offset < c10End) return true;
  if (offset >= 0x02cb && offset <= 0x02d0) return true;
  if (isChassisFeelOffset(offset)) return true;
  return false;
}

function isCriticalSafetyOffset(offset: number): boolean {
  if (offset >= 0x003c && offset <= 0x003f) return true; // ASIL-D diffThresholdNm
  if (offset >= 0x0044 && offset <= 0x0047) return true; // ASIL-D maxTorqueLimit
  if (offset >= 0x00cc && offset <= 0x00d9) return true; // Hard torque clamps (damping, return, curve14, final motor)
  if (offset >= 0x03cc && offset <= 0x03eb) return true; // ASIL-D float speed-torque envelope
  return false;
}

/**
 * Hardware-verified safety corridors for Audi B9 ZF EPS (8W0909144 J/0411 & 7102 TOEM).
 * Derived directly from IDA disassembly of:
 * - sub_471D0 (final motor torque clamp 0x00D8 = 10240 Q10 = 10.00 Nm)
 * - sub_3EDCC (curve14 clamp 0x00D6 = 7168 Q10 = 7.00 Nm)
 * - sub_489C8 (ASIL-D float speed envelope 0x03CC & diff threshold 0x003C = 0.50 Nm)
 * - sub_7C82C (damping clamp 0x00CC = 512 Q10 = 0.50 Nm)
 * - sub_3E428 (return clamps 0x00CE..0x00D4 = 512..1024 Q10)
 * and across all 6 OEM 7102 datasets (S4 0842, A5 0853, RS4 0851, RS5 0848/0888, A5 0781).
 */
export const SAFE_LIMITS = {
  curve14: {
    hardClampQ10: 7168, // 7102[0x00D6] = 7.00 Nm
    recommendedMaxPeakQ10: 6200, // 6.05 Nm (aligned with catalog maxRecommendedY & warn threshold)
    oemMaxQ10: 5939, // RS5 MY24 peak
    requireZeroAtPoint0: true, // All 6 OEMs keep p0 = 0 to avoid center pull/buzz
    safeScaleFactorRange: [0.6, 1.25] as const,
  },
  curve10: {
    hardMaxQ10: 8192, // 8.00 Nm
    recommendedMaxQ10: 5800, // 5.66 Nm (OEM max = 5600)
    requireZeroAtBand0: true, // All 6 OEMs keep 0 km/h row = 0 to avoid idle shudder
    safeScaleFactorRange: [0.6, 1.35] as const,
  },
  modeGain: {
    unityByte: 128, // Q7: 128 = 1.00x
    oemRange: [120, 133] as const,
    recommendedRange: [108, 148] as const, // 0.84x .. 1.16x
    hardRange: [80, 176] as const, // 0.625x .. 1.375x (above this shifts vs ASIL float model)
  },
  lpfMovingQ8: {
    unityStandstill: 256, // 0x0262 & 0x0266 locked at 256 (1.00) below 3 km/h
    oemDefault: 128, // 0x0264 & 0x0268 = 0.50
    recommendedRange: [72, 224] as const, // alpha 0.28 .. 0.88
    hardRange: [48, 256] as const, // synced with 0x0090..0x009F float32!
  },
  dampingT3MidQ10: {
    oemRange: [185, 282] as const,
    recommendedRange: [64, 560] as const, // 0..1024 possible; clamp 0x00CC = 512 protects torque
  },
  dampingT4MaxQ10: {
    oemRange: [750, 1024] as const,
    recommendedRange: [450, 1024] as const,
  },
  returnR2SpeedQ10: {
    oemRange: [532, 1024] as const,
    safeMinFloorQ10: 256, // >= 25% so steering always still centers out of turns
  },
  modeReturnStrength: {
    oemRange: [52, 68] as const,
    safeRange: [34, 90] as const, // 0x01E8..0x01ED
  },
  modeReturnAttack: {
    oemRange: [154, 338] as const,
    safeRange: [90, 400] as const, // 0x01E2..0x01E7 (> 420 risks on-center overshoot)
  },
  parkingHighwaySliders: {
    parkingPctRange: [-25, 25] as const, // Safe 0..15 km/h boost range
    highwayPctRange: [-35, 20] as const, // Safe 68..250 km/h weight/boost range
  },
} as const;

export interface AsilSpeedEnvelope {
  speedsKmh: [number, number, number, number];
  maxMotorNm: [number, number, number, number];
}

export interface SafetyViolation {
  severity: 'warn' | 'danger';
  code: string;
  title: string;
  details: string;
}

export interface CockpitFeelMetrics {
  parkingEasePct: number; // 0..100 (higher = lighter parking)
  highwayWeightPct: number; // 0..100 (higher = heavier highway stability)
  roadFeedbackPct: number; // 0..100 (higher = rawer road texture / less LPF & damping)
  autoCenteringPct: number; // 0..100 (higher = stronger motor return to center)
}

export interface DetailedSafetyReport {
  overall: AsilSafetyWarning;
  envelope: AsilSpeedEnvelope;
  violations: SafetyViolation[];
  bandCeilingsNm: number[];
  bandEditedPeakNm: number[];
  cockpitMetrics: CockpitFeelMetrics;
}

/** Reads the exact 4-point ASIL-D float speed-torque envelope from 7102[0x03CC..0x03EB]. */
export function readAsilSpeedEnvelope(bytes: Uint8Array): AsilSpeedEnvelope {
  return {
    speedsKmh: [
      readF32LE(bytes, 0x03cc),
      readF32LE(bytes, 0x03d0),
      readF32LE(bytes, 0x03d4),
      readF32LE(bytes, 0x03d8),
    ],
    maxMotorNm: [
      readF32LE(bytes, 0x03dc),
      readF32LE(bytes, 0x03e0),
      readF32LE(bytes, 0x03e4),
      readF32LE(bytes, 0x03e8),
    ],
  };
}

/** Linearly interpolates the ASIL-D speed-torque ceiling (Nm) for any vehicle speed. */
export function interpolateAsilCeilingNm(env: AsilSpeedEnvelope, speedKmh: number): number {
  const { speedsKmh: xs, maxMotorNm: ys } = env;
  if (speedKmh <= xs[0]) return ys[0];
  if (speedKmh >= xs[3]) return ys[3];
  for (let i = 0; i < 3; i++) {
    if (speedKmh <= xs[i + 1]) {
      const span = xs[i + 1] - xs[i] || 1;
      const t = (speedKmh - xs[i]) / span;
      return ys[i] + (ys[i + 1] - ys[i]) * t;
    }
  }
  return ys[3];
}

/** Clamps a manual curve Y entry into safe physical hardware boundaries. */
export function clampSafeCurveCell(
  layer: CurveLayerId,
  band: number,
  pointIndex: number,
  value: number,
): number {
  if (layer === 'curve14' && pointIndex === 0) return 0;
  if (layer === 'curve10' && band === 0) return 0;
  const maxVal =
    layer === 'curve14' ? SAFE_LIMITS.curve14.hardClampQ10 : SAFE_LIMITS.curve10.hardMaxQ10;
  return Math.max(0, Math.min(maxVal, Math.round(value)));
}

/**
 * Reads sub_3F2D0's cold-weather speed multiplier (7102[0x0DE4], cnt=6, Q10).
 * Firmware J0411 (sub_3F2D0 + sub_93F2 @ 0x0DA24A) gates this table by temperature factor
 * 7102[0x0DD8] (X=[65 (+15°C), 70 (+20°C)], Y=[1024, 0]) and overall cold boost 7102[0x0DB4]
 * (1024 @ >=+23°C). At normal operating temperatures (>=+20..23°C), sub_3F2D0 outputs
 * uRamfedf0e8e = 1024 (1.000x) across ALL speeds; 0x0DE4 only attenuates <20°C cold boost.
 */
export function readSub3F2D0SpeedScalar(bytes: Uint8Array, speedKmh: number): number {
  const cnt = Math.min(8, Math.max(2, readU16LE(bytes, 0x0de4)));
  const xs: number[] = [];
  const ys: number[] = [];
  for (let i = 0; i < cnt; i++) {
    xs.push(readU16LE(bytes, 0x0de6 + i * 2) / 64);
    ys.push(readU16LE(bytes, 0x0de6 + cnt * 2 + i * 2) / 1024);
  }
  if (speedKmh <= xs[0]) return ys[0];
  if (speedKmh >= xs[cnt - 1]) return ys[cnt - 1];
  for (let i = 0; i < cnt - 1; i++) {
    if (speedKmh <= xs[i + 1]) {
      const span = xs[i + 1] - xs[i] || 1;
      const t = (speedKmh - xs[i]) / span;
      return ys[i] + (ys[i + 1] - ys[i]) * t;
    }
  }
  return ys[cnt - 1];
}

/** Evaluates ASIL-D safety margins, envelope headroom, LPF sync, tamper integrity, and deadzone integrity. */
export function evaluateDetailedSafety(
  edited: Parsed7102,
  stock: Parsed7102,
  activeMode: DriveSelectMode = 2,
): DetailedSafetyReport {
  const editedEnvelope = readAsilSpeedEnvelope(edited.bytes);
  const stockEnvelope = readAsilSpeedEnvelope(stock.bytes);
  const rs5Bytes = getCanonicalRs5BytesForSafety();
  const violations: SafetyViolation[] = [];
  let maxDeltaPct = 0;
  let maxCellQ10 = 0;
  let hasZeroPointViolation = false;
  let hasNonMonotonicViolation = false;
  let hasBand0C10Violation = false;
  let hasSpeedCeilingViolation = false;
  let hasHardCellClampViolation = false;
  let invalidModelDetail: string | null = null;

  const isEnvelopeFinite = (env: AsilSpeedEnvelope, diffNm: number) =>
    env.speedsKmh.every((v) => Number.isFinite(v) && v >= 0) &&
    env.speedsKmh.every((v, idx, arr) => idx === 0 || arr[idx - 1] <= v) &&
    env.maxMotorNm.every((v) => Number.isFinite(v) && v > 0) &&
    Number.isFinite(diffNm) &&
    diffNm > 0;

  const isEditedEnvelopeValid = isEnvelopeFinite(editedEnvelope, edited.asilParams.diffThresholdNm);
  const isStockEnvelopeValid = isEnvelopeFinite(stockEnvelope, stock.asilParams.diffThresholdNm);

  if (!isEditedEnvelopeValid || !isStockEnvelopeValid) {
    invalidModelDetail =
      'Non-finite or malformed ASIL-D envelope/threshold floats in 7102 (0x003C / 0x03CC..0x03EB).';
  }

  // Detect tampering of critical ASIL/clamp bytes and any unknown bytes outside maps/chassis vs stock & canonical RS5
  let criticalTamperedCount = 0;
  let unknownModifiedCount = 0;
  const dataLimit = edited.bytes.length - 4;
  for (let i = 0; i < dataLimit; i++) {
    if (edited.bytes[i] === stock.bytes[i] || edited.bytes[i] === rs5Bytes[i]) continue;
    if (isCriticalSafetyOffset(i)) {
      criticalTamperedCount++;
    } else if (!isKnownEditableOffset(i)) {
      unknownModifiedCount++;
    }
  }

  if (!edited.trailerCrcValid) {
    violations.push({
      severity: 'danger',
      code: 'trailer_crc_invalid',
      title: 'Invalid 7102 trailer CRC32 (0x1FFC)',
      details:
        'The 8 KB 7102 payload failed its internal CRC32 check. Re-export or re-import a valid package.',
    });
  }

  if (criticalTamperedCount > 0) {
    violations.push({
      severity: 'danger',
      code: 'asil_params_tampered',
      title: `Critical ASIL-D / hardware clamp bytes modified (${criticalTamperedCount} B)`,
      details:
        'Safety thresholds (0x003C/0x0044), torque clamps (0x00CC..0x00D9), or ASIL-D speed envelope (0x03CC..0x03EB) differ from verified OEM stock.',
    });
  }

  if (unknownModifiedCount > 0) {
    violations.push({
      severity: 'danger',
      code: 'unknown_bytes_modified',
      title: `${unknownModifiedCount} bytes modified outside known steering maps/chassis`,
      details:
        'Unrecognized bytes differ from both OEM A/S (0853) and RS5 (0848) baselines. Inspect Limits & Diff or reset to OEM stock.',
    });
  }

  // Always evaluate headroom against the trusted stock ASIL-D envelope (never trust tampered edited floats)
  const envelope = isStockEnvelopeValid ? stockEnvelope : editedEnvelope;
  const trustedDiffThresholdNm = isStockEnvelopeValid
    ? stock.asilParams.diffThresholdNm
    : edited.asilParams.diffThresholdNm;

  const bandEditedPeakNm = new Array<number>(8).fill(0);
  const bandCeilingsRaw = edited.curve14SpeedsKmh.map((spd) =>
    isStockEnvelopeValid ? interpolateAsilCeilingNm(envelope, spd) : Number.NaN,
  );
  const bandCeilingsNm = bandCeilingsRaw.map((v) =>
    Number.isFinite(v) ? Number(v.toFixed(2)) : 0,
  );

  for (let r = 0; r < edited.curve14.length; r++) {
    const rowE = edited.curve14[r];
    const rowS = stock.curve14[r];
    const gainScale = edited.modeGains.curve14[rowE.mode] / 128;
    const coldSpeedScalar = readSub3F2D0SpeedScalar(edited.bytes, rowE.speedKmh);
    if (!Number.isFinite(coldSpeedScalar) || coldSpeedScalar < 0) {
      invalidModelDetail ??= 'Malformed sub_3F2D0 cold-temp speed multiplier table (0x0DE4).';
    }
    const rowPeakQ10 = Math.max(...rowE.y);
    const stockPeakQ10 = Math.max(...rowS.y);
    // Firmware J0411 sub_3EDCC: 0x02CE modeGain scales X input torsion torque BEFORE lookup,
    // never Y output. Evaluate realistic 8.0 Nm driver-torque peak via X-scaling (bounded by tableMaxNm),
    // and check ASIL ceiling against the full tableMaxNm so gain < 128 never masks over-ceiling curves.
    const tableMaxNm = rowPeakQ10 / 1024;
    const stockTableMaxNm = stockPeakQ10 / 1024;
    const xScaledPeakNm = interpPiecewiseLinear(rowE.x, rowE.y, 8192 * gainScale) / 1024;
    if (Number.isFinite(xScaledPeakNm)) {
      bandEditedPeakNm[rowE.speedBand] = Math.max(
        bandEditedPeakNm[rowE.speedBand],
        Number(xScaledPeakNm.toFixed(2)),
      );
    }

    if (rowE.y[0] > 0) hasZeroPointViolation = true;

    const isFactoryRs5Row = matchesFactoryRs5Row(
      edited,
      stock,
      'curve14',
      rowE.speedBand,
      rowE.mode,
    );

    const bandCeiling = bandCeilingsRaw[rowE.speedBand];
    if (!isFactoryRs5Row && Number.isFinite(bandCeiling) && Number.isFinite(tableMaxNm)) {
      const allowedCeiling =
        Math.max(bandCeiling, stockTableMaxNm) + trustedDiffThresholdNm;
      if (tableMaxNm > allowedCeiling) {
        hasSpeedCeilingViolation = true;
      }
    }

    for (let i = 0; i < rowE.y.length; i++) {
      if (i + 1 < rowE.y.length && (rowE.y[i + 1] < rowE.y[i] || rowE.x[i + 1] < rowE.x[i])) {
        hasNonMonotonicViolation = true;
      }
      if (rowE.y[i] > SAFE_LIMITS.curve14.hardClampQ10) {
        hasHardCellClampViolation = true;
      }
      if (rowE.y[i] > maxCellQ10) maxCellQ10 = rowE.y[i];
      if (!isFactoryRs5Row && rowS.y[i] > 50) {
        const pct = Math.abs(((rowE.y[i] - rowS.y[i]) / rowS.y[i]) * 100);
        if (pct > maxDeltaPct) maxDeltaPct = pct;
      }
    }
  }

  for (let r = 0; r < edited.curve10.length; r++) {
    const rowE = edited.curve10[r];
    const rowS = stock.curve10[r];
    if (rowE.speedBand === 0 && rowE.y.some((v) => v > 0)) {
      hasBand0C10Violation = true;
    }
    const isFactoryRs5Row = matchesFactoryRs5Row(
      edited,
      stock,
      'curve10',
      rowE.speedBand,
      rowE.mode,
    );
    for (let i = 0; i < rowE.y.length; i++) {
      if (rowE.y[i] > SAFE_LIMITS.curve10.hardMaxQ10) {
        hasHardCellClampViolation = true;
      }
      if (rowE.y[i] > maxCellQ10) maxCellQ10 = rowE.y[i];
      if (!isFactoryRs5Row && rowS.y[i] > 50) {
        const pct = Math.abs(((rowE.y[i] - rowS.y[i]) / rowS.y[i]) * 100);
        if (pct > maxDeltaPct) maxDeltaPct = pct;
      }
    }
  }

  if (invalidModelDetail) {
    violations.push({
      severity: 'danger',
      code: 'asil_invalid_model',
      title: 'Corrupt or unreadable ASIL-D model parameters',
      details: invalidModelDetail,
    });
  }

  if (hasZeroPointViolation) {
    violations.push({
      severity: 'danger',
      code: 'c14_zero_point',
      title: 'Non-zero assist at center point (X0) in curve14',
      details:
        'All OEM B9 datasets keep point X0 at 0 Nm assist. A non-zero value can cause center pull or steering wheel buzz.',
    });
  }

  if (hasNonMonotonicViolation) {
    violations.push({
      severity: 'danger',
      code: 'c14_non_monotonic',
      title: 'Non-monotonic curve14 X or Y table (sub_40516 -> DTC 0x3998)',
      details:
        'Firmware ASIL monitor sub_40516 requires strictly non-decreasing X and Y breakpoints across every curve14 row.',
    });
  }

  if (hasHardCellClampViolation) {
    violations.push({
      severity: 'danger',
      code: 'cell_hard_clamp',
      title: 'Table cell exceeds firmware safety clamp',
      details: `curve14 must stay <= ${SAFE_LIMITS.curve14.hardClampQ10} Q10 and curve10 <= ${SAFE_LIMITS.curve10.hardMaxQ10} Q10.`,
    });
  }

  if (hasBand0C10Violation) {
    violations.push({
      severity: 'danger',
      code: 'c10_band0',
      title: 'Non-zero values in 0 km/h row of curve10',
      details:
        'Stock 0 km/h row of curve10 must remain 0 to prevent stationary shudder while parked.',
    });
  }
  if (hasSpeedCeilingViolation) {
    violations.push({
      severity: 'danger',
      code: 'asil_speed_ceiling',
      title: 'curve14 peak exceeds ASIL-D speed-torque ceiling 7102[0x03CC]',
      details: `Peak assist exceeds stock ASIL-D envelope + ${trustedDiffThresholdNm.toFixed(2)} Nm threshold (250 km/h limit: ${bandCeilingsNm[7].toFixed(2)} Nm).`,
    });
  }

  const chassis = readChassisFeel(edited.bytes);
  if (!chassis.lpfAsilSyncValid) {
    violations.push({
      severity: 'danger',
      code: 'asil_lpf_desync',
      title: 'ASIL-D LPF mirror desync (0x0090 ↔ 0x0262)',
      details:
        'sub_489C8 float32 filter does not match sub_471D0 Q8 LPF. Move the Road Feel slider to auto-resync both.',
    });
  }
  if (
    chassis.lpfMovingQ8 < SAFE_LIMITS.lpfMovingQ8.hardRange[0] ||
    chassis.lpfMovingQ8 > SAFE_LIMITS.lpfMovingQ8.hardRange[1]
  ) {
    violations.push({
      severity: 'danger',
      code: 'lpf_out_of_range',
      title: `LPF cutoff out of safe bounds (${chassis.lpfMovingQ8} Q8)`,
      details: `Allowed hardware range is ${SAFE_LIMITS.lpfMovingQ8.hardRange[0]}..${SAFE_LIMITS.lpfMovingQ8.hardRange[1]} Q8.`,
    });
  }

  // Enforce R2 active return speed-gain floor (0x0B4C, cnt=6)
  const r2Cnt = Math.min(6, Math.max(2, readU16LE(edited.bytes, 0x0b4c)));
  let r2MinY = 1024;
  for (let i = 0; i < r2Cnt; i++) {
    r2MinY = Math.min(r2MinY, readU16LE(edited.bytes, 0x0b4e + r2Cnt * 2 + i * 2));
  }
  if (r2MinY < SAFE_LIMITS.returnR2SpeedQ10.safeMinFloorQ10) {
    violations.push({
      severity: r2MinY < 128 ? 'danger' : 'warn',
      code: 'return_r2_floor',
      title: `Low R2 active return floor (${r2MinY} Q10)`,
      details: `Active return table 0x0B4C drops below safe floor (${SAFE_LIMITS.returnR2SpeedQ10.safeMinFloorQ10} Q10), weakening self-centering out of turns.`,
    });
  }

  let hasSoftReturnWarn = false;
  for (const mr of chassis.modeReturns) {
    if (
      mr.returnStrengthGain < 20 ||
      mr.returnStrengthGain > 120 ||
      mr.returnAttackGain < 40 ||
      mr.returnAttackGain > 600
    ) {
      violations.push({
        severity: 'danger',
        code: 'return_out_of_range',
        title: `Out-of-range return scalar in ${DRIVE_SELECT_LABELS[mr.mode]}`,
        details: `Return strength=${mr.returnStrengthGain} (20..120), snap speed=${mr.returnAttackGain} (40..600).`,
      });
      break;
    }
    if (
      !hasSoftReturnWarn &&
      (mr.returnStrengthGain < SAFE_LIMITS.modeReturnStrength.safeRange[0] ||
        mr.returnStrengthGain > SAFE_LIMITS.modeReturnStrength.safeRange[1] ||
        mr.returnAttackGain < SAFE_LIMITS.modeReturnAttack.safeRange[0] ||
        mr.returnAttackGain > SAFE_LIMITS.modeReturnAttack.safeRange[1])
    ) {
      hasSoftReturnWarn = true;
      violations.push({
        severity: 'warn',
        code: 'return_soft_range',
        title: `Aggressive return scalar in ${DRIVE_SELECT_LABELS[mr.mode]}`,
        details: `Recommended range: strength ${SAFE_LIMITS.modeReturnStrength.safeRange[0]}..${SAFE_LIMITS.modeReturnStrength.safeRange[1]}, snap speed ${SAFE_LIMITS.modeReturnAttack.safeRange[0]}..${SAFE_LIMITS.modeReturnAttack.safeRange[1]}.`,
      });
    }
  }

  const hardGainHits: string[] = [];
  const softGainHits: string[] = [];
  for (const layerId of ['curve10', 'curve14'] as const) {
    for (let m = 0; m < 3; m++) {
      const g = edited.modeGains[layerId][m];
      const tag = `${layerId} ${DRIVE_SELECT_LABELS[m as DriveSelectMode]}=${g}`;
      if (g < SAFE_LIMITS.modeGain.hardRange[0] || g > SAFE_LIMITS.modeGain.hardRange[1]) {
        hardGainHits.push(tag);
      } else if (
        g < SAFE_LIMITS.modeGain.recommendedRange[0] ||
        g > SAFE_LIMITS.modeGain.recommendedRange[1]
      ) {
        softGainHits.push(tag);
      }
    }
  }
  if (hardGainHits.length > 0) {
    violations.push({
      severity: 'danger',
      code: 'mode_gain_hard',
      title: `Extreme Mode Gain (${hardGainHits[0]} / 128)`,
      details: `Hard safe range is ${SAFE_LIMITS.modeGain.hardRange[0]}..${SAFE_LIMITS.modeGain.hardRange[1]} (affected: ${hardGainHits.join(', ')}).`,
    });
  }
  if (softGainHits.length > 0) {
    violations.push({
      severity: 'warn',
      code: 'mode_gain_soft',
      title: `Aggressive Mode Gain (${softGainHits[0]} / 128)`,
      details: `Recommended green corridor is ${SAFE_LIMITS.modeGain.recommendedRange[0]}..${SAFE_LIMITS.modeGain.recommendedRange[1]} (${softGainHits.join(', ')}).`,
    });
  }

  // Compute human cockpit telemetry (0..100%) for the active Drive Select mode using true X-scaled curve14 lookup
  const parkRowsEdited = edited.curve14.filter((r) => r.mode === activeMode && r.speedBand === 0);
  const parkRowsStock = stock.curve14.filter((r) => r.mode === activeMode && r.speedBand === 0);
  const hwyRowsEdited = edited.curve14.filter((r) => r.mode === activeMode && r.speedBand >= 5);
  const hwyRowsStock = stock.curve14.filter((r) => r.mode === activeMode && r.speedBand >= 5);

  const activeGainScale = edited.modeGains.curve14[activeMode] / 128;
  const stockActiveGainScale = stock.modeGains.curve14[activeMode] / 128;
  const evalMeanAssistRatio = (
    editedRows: typeof parkRowsEdited,
    stockRows: typeof parkRowsStock,
  ) => {
    let eSum = 0;
    let sSum = 0;
    for (let idx = 0; idx < Math.min(editedRows.length, stockRows.length); idx++) {
      const rE = editedRows[idx];
      const rS = stockRows[idx];
      for (const x of rS.x.slice(2)) {
        eSum += interpPiecewiseLinear(rE.x, rE.y, x * activeGainScale);
        sSum += interpPiecewiseLinear(rS.x, rS.y, x * stockActiveGainScale);
      }
    }
    return sSum > 0 ? eSum / sSum : 1;
  };
  const parkRatio = evalMeanAssistRatio(parkRowsEdited, parkRowsStock);
  const hwyRatio = evalMeanAssistRatio(hwyRowsEdited, hwyRowsStock);

  const modeReturn = chassis.modeReturns[activeMode];
  const parkingEasePct = Math.max(5, Math.min(98, Math.round(62 + (parkRatio - 1) * 120)));
  // Heavy highway weight is inverse of effective assist ratio
  const highwayWeightPct = Math.max(5, Math.min(98, Math.round(52 + (1 - hwyRatio) * 130)));
  const roadFeedbackPct = Math.max(
    5,
    Math.min(
      98,
      Math.round(50 + (chassis.roadFilterScore + chassis.speedDampingScore + chassis.rateDampingScore) / 6),
    ),
  );
  const autoCenteringPct = Math.max(
    5,
    Math.min(
      98,
      Math.round(55 - modeReturn.returnStrengthScore * 0.28 - chassis.activeReturnScore * 0.14),
    ),
  );

  // Explicit violation whenever delta/peak crosses danger threshold so UI never prints green "0 violations" on danger
  if (
    (maxCellQ10 > 7500 || maxDeltaPct > 40) &&
    !violations.some((v) => v.severity === 'danger')
  ) {
    violations.push({
      severity: 'danger',
      code: 'asil_extreme_delta',
      title: `Extreme boost delta (${Math.round(maxDeltaPct)}%, peak ${(maxCellQ10 / 1024).toFixed(2)} Nm)`,
      details: `Large deviation from baseline exceeds ASIL-D comfort margin (0x003C=${trustedDiffThresholdNm.toFixed(2)} Nm).`,
    });
  }

  // Always order critical danger violations first
  violations.sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'danger' ? -1 : 1));

  // Determine overall severity compatible with ASIL threshold & existing assertions
  let severity: AsilSafetyWarning['severity'] = 'ok';
  if (
    maxCellQ10 > 7500 ||
    maxDeltaPct > 40 ||
    violations.some((v) => v.severity === 'danger')
  ) {
    severity = 'danger';
  } else if (
    maxCellQ10 > 6200 ||
    maxDeltaPct > 22 ||
    violations.some((v) => v.severity === 'warn')
  ) {
    severity = 'warn';
  }

  let message: string;
  if (violations.length > 0 && severity !== 'ok') {
    message = `${violations[0].title}: ${violations[0].details}`;
  } else if (severity === 'danger') {
    message = `High ASIL-D deviation risk (${Math.round(maxDeltaPct)}% delta, peak ${(maxCellQ10 / 1024).toFixed(2)} Nm vs 0x003C=${trustedDiffThresholdNm.toFixed(2)} Nm). Reduce extreme boost deltas.`;
  } else if (severity === 'warn') {
    message = `Elevated tuning delta (+-${Math.round(maxDeltaPct)}%, peak ${(maxCellQ10 / 1024).toFixed(2)} Nm). Within ASIL-D headroom (0x03CC @ 250 = ${bandCeilingsNm[7]} Nm).`;
  } else {
    message = `Within safe ASIL-D corridor (delta ${Math.round(maxDeltaPct)}%, peak ${(maxCellQ10 / 1024).toFixed(2)} Nm, hard limit ±10.0 Nm).`;
  }

  return {
    overall: {
      severity,
      maxDeltaPct: Math.round(maxDeltaPct),
      maxCellQ10,
      message,
    },
    envelope,
    violations,
    bandCeilingsNm,
    bandEditedPeakNm,
    cockpitMetrics: {
      parkingEasePct,
      highwayWeightPct,
      roadFeedbackPct,
      autoCenteringPct,
    },
  };
}

/**
 * Cockpit helper: sets Parking (band 0) and Highway (bands 5..7) % offsets on curve14
 * while proportionally scaling current column curves so preset shapes & manual tweaks survive.
 */
export function applyParkingAndHighwayWeight(
  currentBytes: Uint8Array,
  baseStockBytes: Uint8Array,
  mode: DriveSelectMode | 'all',
  parkingPct: number,
  highwayPct: number,
  changedAxis?: 'park' | 'hwy',
): Uint8Array {
  const c14Offset = 0x1224;
  const stride = 0x3c;
  const measureRatio = (m: DriveSelectMode, fromBand: number, toBand: number): number => {
    let curSum = 0;
    let baseSum = 0;
    for (let band = fromBand; band <= toBand; band++) {
      const ro = c14Offset + (band * 3 + m) * stride;
      const curX: number[] = [];
      const baseX: number[] = [];
      const baseY: number[] = [];
      let sameX = true;
      for (let p = 0; p < 14; p++) {
        const cx = readU16LE(currentBytes, ro + 2 + p * 2);
        const bx = readU16LE(baseStockBytes, ro + 2 + p * 2);
        const by = readU16LE(baseStockBytes, ro + 2 + 28 + p * 2);
        curX.push(cx);
        baseX.push(bx);
        baseY.push(by);
        if (cx !== bx) sameX = false;
      }
      for (let p = 2; p < 14; p++) {
        const yOff = ro + 2 + 28 + p * 2;
        curSum += readU16LE(currentBytes, yOff);
        baseSum += sameX ? baseY[p] : interpPiecewiseLinear(baseX, baseY, curX[p]);
      }
    }
    return baseSum > 0 ? curSum / baseSum : 1;
  };

  const safeParkPct = Math.max(
    SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[0],
    Math.min(SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[1], parkingPct),
  );
  const safeHwyPct = Math.max(
    SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[0],
    Math.min(SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[1], highwayPct),
  );

  const out = new Uint8Array(currentBytes);
  for (let m = 0; m < 3; m++) {
    if (mode !== 'all' && m !== mode) continue;
    const dm = m as DriveSelectMode;
    // Preserve untouched axis exact ratio & skip untouched endpoint bands byte-for-byte
    const pF = changedAxis === 'hwy' ? measureRatio(dm, 0, 0) : 1 + safeParkPct / 100;
    const hF = changedAxis === 'park' ? measureRatio(dm, 5, 7) : 1 + safeHwyPct / 100;
    const bandFactors = [
      pF,
      pF * 0.9 + hF * 0.1,
      pF * 0.65 + hF * 0.35,
      pF * 0.4 + hF * 0.6,
      pF * 0.2 + hF * 0.8,
      hF,
      hF,
      hF,
    ];

    for (let band = 0; band < 8; band++) {
      if (changedAxis === 'park' && band >= 5) continue;
      if (changedAxis === 'hwy' && band <= 0) continue;
      const targetF = bandFactors[band];
      const ro = c14Offset + (band * 3 + m) * stride;
      const curBandRatio = measureRatio(dm, band, band);
      const stepFactor = curBandRatio > 0 ? targetF / curBandRatio : targetF;
      if (Math.abs(stepFactor - 1) < 1e-4) continue;

      for (let p = 1; p < 14; p++) {
        const yOff = ro + 2 + 28 + p * 2;
        const curY = currentBytes[yOff] | (currentBytes[yOff + 1] << 8);
        if (curY === 0) continue;
        const nextY = Math.max(
          0,
          Math.min(SAFE_LIMITS.curve14.hardClampQ10, Math.round(curY * stepFactor)),
        );
        writeU16LE(out, yOff, nextY);
      }
    }
  }
  return withRecalculatedTrailerCrc32(out);
}
