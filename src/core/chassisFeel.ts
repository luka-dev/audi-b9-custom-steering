import { interpPiecewiseLinear, readU16LE, withRecalculatedTrailerCrc32, writeU16LE } from './crc32';
import type { ChassisFeelState, DriveSelectMode, ModeChassisReturnState } from './types';

/**
 * Verified J0411 (sub_471D0, sub_489C8, sub_7C82C, sub_3E428) offsets in 7102 TOEM.
 *
 * CRITICAL ASIL-D SAFETY INVARIANT:
 * `sub_471D0` reads Q8 uint16 LPF coefficients at 0x0262..0x0269, while ASIL-D safety
 * monitor `sub_489C8` reads float32 LPF mirrors at 0x0090..0x009F. Both MUST stay synced
 * (`f32 = u16 / 256`) to prevent false torque-deviation trips at `0x003C` (0.5 Nm).
 */
export const CHASSIS_OFFSETS = {
  lpfAsilFloatStart: 0x0090, // 4x float32 LE [standstill_s1, moving_s1, standstill_s2, moving_s2]
  lpfAsilFloatEnd: 0x009f,
  returnAttackModeStart: 0x01e2, // 3x u16 LE [Comfort, Auto, Dynamic] sub_3E428 slew/attack gain (ptr 0x0544)
  returnAttackModeEnd: 0x01e7,
  returnStrengthModeStart: 0x01e8, // 3x u16 LE [Comfort, Auto, Dynamic] sub_3E428 return strength (ptr 0x0568)
  returnStrengthModeEnd: 0x01ed,
  lpfDriverQ8Start: 0x0262, // 4x uint16 LE Q8 (stock: [256, 128, 256, 128])
  lpfDriverQ8End: 0x0269,
  dampingT3Start: 0x0b08, // sub_7C82C speed damping gain (cnt=4, u16 x4 X, u16 x4 Y, pad=0) -> 20B
  dampingT3End: 0x0b1b,
  dampingT4Start: 0x0b1c, // sub_7C82C rate/angle damping gain (cnt=4, 20B)
  dampingT4End: 0x0b2f,
  returnR2Start: 0x0b4c, // sub_3E428 active return speed gain (cnt=6, u16 x6 X, u16 x6 Y, pad=0) -> 28B
  returnR2End: 0x0b67,
  returnModeCurveStart: 0x0b68, // 3x cnt=10 tables (stride 0x2C: 0x0B68 C, 0x0B94 A, 0x0BC0 D -> ptr 0x0550)
  returnModeCurveEnd: 0x0beb,
  returnAngleDecayModeStart: 0x0bec, // 3x cnt=15 tables (stride 0x40: 0x0BEC C, 0x0C2C A, 0x0C6C D -> ptr 0x055C)
  returnAngleDecayModeEnd: 0x0cab,
  returnDriverTorqueModeStart: 0x0cac, // 3x cnt=15 tables (stride 0x40: 0x0CAC C, 0x0CEC A, 0x0D2C D -> ptr 0x0574)
  returnDriverTorqueModeEnd: 0x0d6b,
} as const;

export const MODE_RETURN_EXTENDED_STRIDE = 0x40;
export const MODE_RETURN_EXTENDED_BYTES = 62; // cnt=15 (2 + 15*2 + 15*2)

export type ChassisAxisId = 'roadFilter' | 'speedDamping' | 'rateDamping' | 'activeReturn';
export type ModeReturnAxisId = 'returnStrength' | 'returnAttack';

const MODE_RETURN_CURVE_STRIDE = 0x2c;
const MODE_RETURN_CURVE_LEN = 10;

// Verified OEM Comfort (S4 0842 / A5 0853 / RS4 0851) per Drive Select baseline
const MODE_RETURN_ATTACK = {
  cruiser: [100, 115, 130] as [number, number, number],
  comfort: [154, 170, 179] as [number, number, number],
  track: [290, 320, 360] as [number, number, number], // RS5 0848 is [287, 307, 338]
};

const MODE_RETURN_STRENGTH = {
  cruiser: [84, 78, 70] as [number, number, number],
  comfort: [68, 62, 55] as [number, number, number],
  track: [46, 42, 36] as [number, number, number], // RS5 0848 is [66, 62, 52]
};

const MODE_RETURN_CURVE_X: [number[], number[], number[]] = [
  [0, 320, 960, 1920, 3200, 5760, 8960, 11840, 14080, 16000],
  [0, 320, 832, 1728, 2880, 5440, 9088, 11840, 14080, 16000],
  [0, 320, 960, 1920, 3200, 5120, 8960, 11840, 14080, 16000],
];

const MODE_RETURN_CURVE_Y_OEM: [number[], number[], number[]] = [
  [154, 399, 565, 667, 705, 737, 776, 817, 872, 944],
  [154, 412, 567, 685, 733, 768, 816, 860, 922, 1000],
  [154, 436, 614, 720, 766, 792, 845, 896, 959, 1034],
];

const MODE_RETURN_CURVE_Y_RS5: [number[], number[], number[]] = [
  [154, 377, 490, 572, 616, 646, 693, 721, 752, 775],
  [154, 412, 516, 608, 651, 686, 734, 763, 791, 822],
  [154, 425, 584, 689, 732, 755, 792, 827, 853, 870],
];

interface CurveEndpoints {
  count: number;
  cruiserX: number[];
  cruiserY: number[];
  comfortX: number[];
  comfortY: number[];
  trackX: number[];
  trackY: number[];
}

// Anchored directly to OEM Comfort (S4 0842 / A5 0853 / RS4 0851) at score=0
// and calibrated symmetrically around RS5 0848 / RS5 MY24 0888 trends.
const T3_ENDPOINTS: CurveEndpoints = {
  count: 4,
  cruiserX: [0, 3200, 7680, 16000],
  cruiserY: [0, 160, 520, 1024],
  comfortX: [0, 3840, 9088, 16000], // OEM Comfort X (0, 60, 142, 250 km/h)
  comfortY: [0, 68, 282, 1024],
  trackX: [0, 4480, 9600, 16000],
  trackY: [0, 16, 96, 768],
};

const T4_ENDPOINTS: CurveEndpoints = {
  count: 4,
  cruiserX: [0, 380, 600, 850],
  cruiserY: [0, 140, 560, 1024],
  comfortX: [0, 425, 660, 850], // OEM Comfort
  comfortY: [0, 77, 384, 1024],
  trackX: [0, 400, 640, 850], // Mirrors RS5 MY24 drop at high rate
  trackY: [0, 24, 150, 520],
};

const R2_ENDPOINTS: CurveEndpoints = {
  count: 6,
  cruiserX: [0, 1152, 2816, 4928, 7680, 12800],
  cruiserY: [960, 992, 1024, 1024, 1024, 1024],
  comfortX: [0, 1152, 2816, 4928, 7680, 12800], // OEM Comfort
  comfortY: [788, 853, 922, 973, 1004, 1024],
  trackX: [0, 768, 1920, 4480, 7040, 12800], // RS5 breakpoints
  trackY: [380, 340, 410, 760, 960, 1024],
};

const LPF_MOVING_Q8 = {
  cruiser: 72, // 0.28125 double-pole smoothing for pothole/bump isolation
  comfort: 128, // 0.5 OEM stock
  track: 224, // 0.875 near-direct rack feedback
};

function clampScore(score: number): number {
  const clamped = Math.max(-100, Math.min(100, Math.round(score)));
  return clamped === 0 ? 0 : clamped;
}

function readF32LE(buf: Uint8Array, offset: number): number {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 4);
  return view.getFloat32(0, true);
}

function writeF32LE(buf: Uint8Array, offset: number, val: number): void {
  const view = new DataView(buf.buffer, buf.byteOffset + offset, 4);
  view.setFloat32(0, val, true);
}

function lerpArray(a: number[], b: number[], t: number): number[] {
  return a.map((v, idx) => Math.round(v + (b[idx] - v) * t));
}

function evalEndpoints(ep: CurveEndpoints, score: number): { x: number[]; y: number[] } {
  const s = clampScore(score);
  if (s <= 0) {
    const t = (s + 100) / 100; // 0 = cruiser (-100), 1 = comfort (0)
    return {
      x: lerpArray(ep.cruiserX, ep.comfortX, t),
      y: lerpArray(ep.cruiserY, ep.comfortY, t),
    };
  }
  const t = s / 100; // 0 = comfort (0), 1 = track (+100)
  return {
    x: lerpArray(ep.comfortX, ep.trackX, t),
    y: lerpArray(ep.comfortY, ep.trackY, t),
  };
}

function writeCompactCurve(
  buf: Uint8Array,
  startOffset: number,
  x: number[],
  y: number[],
  minNonZero = false,
): void {
  const cnt = x.length;
  writeU16LE(buf, startOffset, cnt);
  for (let i = 0; i < cnt; i++) {
    writeU16LE(buf, startOffset + 2 + i * 2, Math.max(0, Math.min(65535, Math.round(x[i]))));
    // Preserve OEM tails > 1024 (e.g. S4 Dynamic 1034) and Cruiser endpoints up to 1120
    const clampedY = Math.max(minNonZero ? 1 : 0, Math.min(2048, Math.round(y[i])));
    writeU16LE(buf, startOffset + 2 + cnt * 2 + i * 2, clampedY);
  }
  writeU16LE(buf, startOffset + 2 + cnt * 4, 0);
}

function readCompactY(buf: Uint8Array, startOffset: number, count: number): number[] {
  const y: number[] = [];
  for (let i = 0; i < count; i++) {
    y.push(readU16LE(buf, startOffset + 2 + count * 2 + i * 2));
  }
  return y;
}

function inferScoreFromScalar(val: number, lowVal: number, midVal: number, highVal: number): number {
  const increasing = highVal > lowVal;
  if (increasing) {
    if (val <= midVal) {
      const denom = midVal - lowVal || 1;
      return clampScore(((val - lowVal) / denom) * 100 - 100);
    }
    const denom = highVal - midVal || 1;
    return clampScore(((val - midVal) / denom) * 100);
  } else {
    if (val >= midVal) {
      const denom = lowVal - midVal || 1;
      return clampScore(-((val - midVal) / denom) * 100);
    }
    const denom = midVal - highVal || 1;
    return clampScore(((midVal - val) / denom) * 100);
  }
}

/** Returns true if a byte offset in 7102 belongs to our Chassis Feel levers (and ASIL LPF sync). */
export function isChassisFeelOffset(offset: number): boolean {
  return (
    (offset >= CHASSIS_OFFSETS.lpfAsilFloatStart && offset <= CHASSIS_OFFSETS.lpfAsilFloatEnd) ||
    (offset >= CHASSIS_OFFSETS.returnAttackModeStart && offset <= CHASSIS_OFFSETS.returnAttackModeEnd) ||
    (offset >= CHASSIS_OFFSETS.returnStrengthModeStart &&
      offset <= CHASSIS_OFFSETS.returnStrengthModeEnd) ||
    (offset >= CHASSIS_OFFSETS.lpfDriverQ8Start && offset <= CHASSIS_OFFSETS.lpfDriverQ8End) ||
    (offset >= CHASSIS_OFFSETS.dampingT3Start && offset <= CHASSIS_OFFSETS.dampingT3End) ||
    (offset >= CHASSIS_OFFSETS.dampingT4Start && offset <= CHASSIS_OFFSETS.dampingT4End) ||
    (offset >= CHASSIS_OFFSETS.returnR2Start && offset <= CHASSIS_OFFSETS.returnR2End) ||
    (offset >= CHASSIS_OFFSETS.returnModeCurveStart && offset <= CHASSIS_OFFSETS.returnModeCurveEnd) ||
    (offset >= CHASSIS_OFFSETS.returnAngleDecayModeStart &&
      offset <= CHASSIS_OFFSETS.returnAngleDecayModeEnd) ||
    (offset >= CHASSIS_OFFSETS.returnDriverTorqueModeStart &&
      offset <= CHASSIS_OFFSETS.returnDriverTorqueModeEnd)
  );
}

function readModeReturnState(bytes: Uint8Array, mode: DriveSelectMode): ModeChassisReturnState {
  const returnAttackGain = readU16LE(bytes, CHASSIS_OFFSETS.returnAttackModeStart + mode * 2);
  const returnStrengthGain = readU16LE(bytes, CHASSIS_OFFSETS.returnStrengthModeStart + mode * 2);
  const curveOff = CHASSIS_OFFSETS.returnModeCurveStart + mode * MODE_RETURN_CURVE_STRIDE;
  const curveY = readCompactY(bytes, curveOff, MODE_RETURN_CURVE_LEN);
  const returnSpeedPeakQ10 = curveY[MODE_RETURN_CURVE_LEN - 1];

  const returnAttackScore = inferScoreFromScalar(
    returnAttackGain,
    MODE_RETURN_ATTACK.cruiser[mode],
    MODE_RETURN_ATTACK.comfort[mode],
    MODE_RETURN_ATTACK.track[mode],
  );
  const returnStrengthScore = inferScoreFromScalar(
    returnStrengthGain,
    MODE_RETURN_STRENGTH.cruiser[mode],
    MODE_RETURN_STRENGTH.comfort[mode],
    MODE_RETURN_STRENGTH.track[mode],
  );

  return {
    mode,
    returnStrengthScore,
    returnAttackScore,
    returnAttackGain,
    returnStrengthGain,
    returnSpeedPeakQ10,
  };
}

/** Reads the current Rolls-Royce Cruiser (-100) .. Track Sport (+100) parameters from 7102. */
export function readChassisFeel(bytes: Uint8Array): ChassisFeelState {
  const lpf1 = readU16LE(bytes, 0x0264);
  const lpf2 = readU16LE(bytes, 0x0268);
  const lpfMovingQ8 = Math.round((lpf1 + lpf2) / 2);

  const f1 = readF32LE(bytes, 0x0094);
  const f2 = readF32LE(bytes, 0x009c);
  const lpfAsilSyncValid =
    Math.abs(f1 - lpf1 / 256) < 0.002 &&
    Math.abs(f2 - lpf2 / 256) < 0.002 &&
    Math.abs(readF32LE(bytes, 0x0090) - readU16LE(bytes, 0x0262) / 256) < 0.002 &&
    Math.abs(readF32LE(bytes, 0x0098) - readU16LE(bytes, 0x0266) / 256) < 0.002;

  const t3Y = readCompactY(bytes, CHASSIS_OFFSETS.dampingT3Start, T3_ENDPOINTS.count);
  const t4Y = readCompactY(bytes, CHASSIS_OFFSETS.dampingT4Start, T4_ENDPOINTS.count);
  const r2Y = readCompactY(bytes, CHASSIS_OFFSETS.returnR2Start, R2_ENDPOINTS.count);

  const speedDampingMidQ10 = t3Y[2]; // ~140 km/h bucket
  const rateDampingMidQ10 = t4Y[2]; // mid angular velocity bucket
  const activeReturnLowQ10 = r2Y[2]; // ~30-44 km/h bucket

  const roadFilterScore = inferScoreFromScalar(
    lpfMovingQ8,
    LPF_MOVING_Q8.cruiser,
    LPF_MOVING_Q8.comfort,
    LPF_MOVING_Q8.track,
  );
  const speedDampingScore = inferScoreFromScalar(
    speedDampingMidQ10,
    T3_ENDPOINTS.cruiserY[2],
    T3_ENDPOINTS.comfortY[2],
    T3_ENDPOINTS.trackY[2],
  );
  const rateDampingScore = inferScoreFromScalar(
    rateDampingMidQ10,
    T4_ENDPOINTS.cruiserY[2],
    T4_ENDPOINTS.comfortY[2],
    T4_ENDPOINTS.trackY[2],
  );
  const activeReturnScore = inferScoreFromScalar(
    activeReturnLowQ10,
    R2_ENDPOINTS.cruiserY[2],
    R2_ENDPOINTS.comfortY[2],
    R2_ENDPOINTS.trackY[2],
  );

  const masterScore = Math.round(
    (roadFilterScore + speedDampingScore + rateDampingScore + activeReturnScore) / 4,
  );

  const modeReturns: [ModeChassisReturnState, ModeChassisReturnState, ModeChassisReturnState] = [
    readModeReturnState(bytes, 0),
    readModeReturnState(bytes, 1),
    readModeReturnState(bytes, 2),
  ];

  return {
    masterScore,
    roadFilterScore,
    speedDampingScore,
    rateDampingScore,
    activeReturnScore,
    lpfMovingQ8,
    lpfAsilSyncValid,
    speedDampingMidQ10,
    rateDampingMidQ10,
    activeReturnLowQ10,
    modeReturns,
  };
}

/** Updates one individual Chassis Feel axis while preserving ASIL-D float sync and CRC32. */
export function applyChassisFeelAxis(
  rawBytes: Uint8Array,
  axis: ChassisAxisId,
  score: number,
): Uint8Array {
  const out = new Uint8Array(rawBytes);
  const s = clampScore(score);

  if (axis === 'roadFilter') {
    let q8: number;
    if (s <= 0) {
      const t = (s + 100) / 100;
      q8 = Math.round(LPF_MOVING_Q8.cruiser + (LPF_MOVING_Q8.comfort - LPF_MOVING_Q8.cruiser) * t);
    } else {
      const t = s / 100;
      q8 = Math.round(LPF_MOVING_Q8.comfort + (LPF_MOVING_Q8.track - LPF_MOVING_Q8.comfort) * t);
    }
    q8 = Math.max(48, Math.min(256, q8));
    // Keep standstill (0..2 km/h) immediate (256 / 1.0) so parking lock-to-lock stays instant
    writeU16LE(out, 0x0262, 256);
    writeU16LE(out, 0x0264, q8);
    writeU16LE(out, 0x0266, 256);
    writeU16LE(out, 0x0268, q8);
    // Sync sub_489C8 ASIL-D float32 LPF coefficients identically
    writeF32LE(out, 0x0090, 1.0);
    writeF32LE(out, 0x0094, q8 / 256);
    writeF32LE(out, 0x0098, 1.0);
    writeF32LE(out, 0x009c, q8 / 256);
  } else if (axis === 'speedDamping') {
    const { x, y } = evalEndpoints(T3_ENDPOINTS, s);
    writeCompactCurve(out, CHASSIS_OFFSETS.dampingT3Start, x, y);
  } else if (axis === 'rateDamping') {
    const { x, y } = evalEndpoints(T4_ENDPOINTS, s);
    writeCompactCurve(out, CHASSIS_OFFSETS.dampingT4Start, x, y);
  } else if (axis === 'activeReturn') {
    const { x, y } = evalEndpoints(R2_ENDPOINTS, s);
    writeCompactCurve(out, CHASSIS_OFFSETS.returnR2Start, x, y, true);
  }

  return withRecalculatedTrailerCrc32(out);
}

/** Updates one per-Drive-Select active return axis (Comfort=0, Auto=1, Dynamic=2). */
export function applyModeReturnAxis(
  rawBytes: Uint8Array,
  mode: DriveSelectMode,
  axis: ModeReturnAxisId,
  score: number,
): Uint8Array {
  const out = new Uint8Array(rawBytes);
  const s = clampScore(score);

  if (axis === 'returnAttack') {
    const low = MODE_RETURN_ATTACK.cruiser[mode];
    const mid = MODE_RETURN_ATTACK.comfort[mode];
    const high = MODE_RETURN_ATTACK.track[mode];
    const val =
      s <= 0
        ? Math.round(low + ((mid - low) * (s + 100)) / 100)
        : Math.round(mid + ((high - mid) * s) / 100);
    writeU16LE(out, CHASSIS_OFFSETS.returnAttackModeStart + mode * 2, Math.max(40, Math.min(600, val)));
  } else if (axis === 'returnStrength') {
    const low = MODE_RETURN_STRENGTH.cruiser[mode];
    const mid = MODE_RETURN_STRENGTH.comfort[mode];
    const high = MODE_RETURN_STRENGTH.track[mode];
    const gain =
      s <= 0
        ? Math.round(low + ((mid - low) * (s + 100)) / 100)
        : Math.round(mid + ((high - mid) * s) / 100);
    writeU16LE(out, CHASSIS_OFFSETS.returnStrengthModeStart + mode * 2, Math.max(20, Math.min(120, gain)));

    // Proportionally shape per-mode 10-pt speed-return curve (0x0B68 / 0x0B94 / 0x0BC0)
    const curveOff = CHASSIS_OFFSETS.returnModeCurveStart + mode * MODE_RETURN_CURVE_STRIDE;
    const oemY = MODE_RETURN_CURVE_Y_OEM[mode];
    const rs5Y = MODE_RETURN_CURVE_Y_RS5[mode];
    const cruiserY = oemY.map((v, idx) => (idx === 0 ? v : Math.min(1120, Math.round(v * 1.12))));
    let nextY: number[];
    if (s <= 0) {
      const t = (s + 100) / 100;
      nextY = lerpArray(cruiserY, oemY, t);
    } else {
      const t = s / 100;
      nextY = lerpArray(oemY, rs5Y, t);
    }
    writeCompactCurve(out, curveOff, MODE_RETURN_CURVE_X[mode], nextY, true);
  }

  return withRecalculatedTrailerCrc32(out);
}

/** Splits Drive Select character across modes: Comfort = Rolls-Royce (-100), Auto = Balanced (0), Dynamic = Track (+100). */
export function applySplitDriveSelectChassis(rawBytes: Uint8Array): Uint8Array {
  let out = applyModeReturnAxis(rawBytes, 0, 'returnStrength', -100);
  out = applyModeReturnAxis(out, 0, 'returnAttack', -100);
  out = applyModeReturnAxis(out, 1, 'returnStrength', 0);
  out = applyModeReturnAxis(out, 1, 'returnAttack', 0);
  out = applyModeReturnAxis(out, 2, 'returnStrength', 100);
  out = applyModeReturnAxis(out, 2, 'returnAttack', 100);
  return out;
}

/** Applies a unified Rolls-Royce Cruiser (-100) .. Track Sport (+100) character across all global axes. */
export function applyMasterChassisFeel(rawBytes: Uint8Array, score: number): Uint8Array {
  let out = applyChassisFeelAxis(rawBytes, 'roadFilter', score);
  out = applyChassisFeelAxis(out, 'speedDamping', score);
  out = applyChassisFeelAxis(out, 'rateDamping', score);
  out = applyChassisFeelAxis(out, 'activeReturn', score);
  return out;
}

/** Applies factory Audi RS5 (0848) global damping & per-mode Drive Select sub_3E428 return tables. */
export function applyRs5FactoryChassis(rawBytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(rawBytes);
  // Keep OEM LPF (256, 128, 256, 128) synced
  writeU16LE(out, 0x0262, 256);
  writeU16LE(out, 0x0264, 128);
  writeU16LE(out, 0x0266, 256);
  writeU16LE(out, 0x0268, 128);
  writeF32LE(out, 0x0090, 1.0);
  writeF32LE(out, 0x0094, 0.5);
  writeF32LE(out, 0x0098, 1.0);
  writeF32LE(out, 0x009c, 0.5);
  // Exact factory RS5 0848 global T3/T4/R2 values observed in binary
  writeCompactCurve(out, CHASSIS_OFFSETS.dampingT3Start, [0, 3520, 7360, 16000], [0, 37, 185, 1024]);
  writeCompactCurve(out, CHASSIS_OFFSETS.dampingT4Start, [0, 400, 640, 800], [0, 56, 323, 932]);
  writeCompactCurve(
    out,
    CHASSIS_OFFSETS.returnR2Start,
    [0, 768, 1920, 4480, 7040, 12800],
    [614, 532, 594, 903, 1024, 1024],
    true,
  );
  // Exact factory RS5 0848 per-Drive-Select sub_3E428 scalars & mode speed curves
  const rs5Attack = [287, 307, 338];
  const rs5Strength = [66, 62, 52];
  const rs5ModeX = [0, 320, 960, 1920, 3200, 5120, 8960, 11840, 14080, 16000];
  for (let m = 0; m < 3; m++) {
    writeU16LE(out, CHASSIS_OFFSETS.returnAttackModeStart + m * 2, rs5Attack[m]);
    writeU16LE(out, CHASSIS_OFFSETS.returnStrengthModeStart + m * 2, rs5Strength[m]);
    writeCompactCurve(
      out,
      CHASSIS_OFFSETS.returnModeCurveStart + m * MODE_RETURN_CURVE_STRIDE,
      rs5ModeX,
      MODE_RETURN_CURVE_Y_RS5[m],
      true,
    );
  }
  return withRecalculatedTrailerCrc32(out);
}

function copyModeReturnBytes(
  out: Uint8Array,
  donorBytes: Uint8Array,
  targetMode: DriveSelectMode,
  sourceMode: DriveSelectMode,
): void {
  const dstAtt = CHASSIS_OFFSETS.returnAttackModeStart + targetMode * 2;
  const srcAtt = CHASSIS_OFFSETS.returnAttackModeStart + sourceMode * 2;
  const dstStr = CHASSIS_OFFSETS.returnStrengthModeStart + targetMode * 2;
  const srcStr = CHASSIS_OFFSETS.returnStrengthModeStart + sourceMode * 2;
  const dstCrv = CHASSIS_OFFSETS.returnModeCurveStart + targetMode * MODE_RETURN_CURVE_STRIDE;
  const srcCrv = CHASSIS_OFFSETS.returnModeCurveStart + sourceMode * MODE_RETURN_CURVE_STRIDE;
  out.set(donorBytes.subarray(srcAtt, srcAtt + 2), dstAtt);
  out.set(donorBytes.subarray(srcStr, srcStr + 2), dstStr);

  // Keep targetMode's X-axis speed breakpoints locked by interpolating Y values when slots differ
  const dstX: number[] = [];
  const srcX: number[] = [];
  const srcY: number[] = [];
  let sameX = true;
  for (let p = 0; p < MODE_RETURN_CURVE_LEN; p++) {
    const tx = readU16LE(out, dstCrv + 2 + p * 2);
    const sx = readU16LE(donorBytes, srcCrv + 2 + p * 2);
    const sy = readU16LE(donorBytes, srcCrv + 2 + MODE_RETURN_CURVE_LEN * 2 + p * 2);
    dstX.push(tx);
    srcX.push(sx);
    srcY.push(sy);
    if (tx !== sx) sameX = false;
  }

  if (sameX) {
    const yOff = 2 + MODE_RETURN_CURVE_LEN * 2;
    out.set(donorBytes.subarray(srcCrv + yOff, srcCrv + yOff + MODE_RETURN_CURVE_LEN * 2), dstCrv + yOff);
  } else {
    for (let p = 0; p < MODE_RETURN_CURVE_LEN; p++) {
      const val = Math.max(1, Math.min(2048, interpPiecewiseLinear(srcX, srcY, dstX[p])));
      writeU16LE(out, dstCrv + 2 + MODE_RETURN_CURVE_LEN * 2 + p * 2, val);
    }
  }

  // Also transfer sub_3E428 per-mode return angle decay (0x055C) & cornering driver-torque gate (0x0574)
  const dstAng = CHASSIS_OFFSETS.returnAngleDecayModeStart + targetMode * MODE_RETURN_EXTENDED_STRIDE;
  const srcAng = CHASSIS_OFFSETS.returnAngleDecayModeStart + sourceMode * MODE_RETURN_EXTENDED_STRIDE;
  out.set(donorBytes.subarray(srcAng, srcAng + MODE_RETURN_EXTENDED_BYTES), dstAng);

  const dstDrv = CHASSIS_OFFSETS.returnDriverTorqueModeStart + targetMode * MODE_RETURN_EXTENDED_STRIDE;
  const srcDrv = CHASSIS_OFFSETS.returnDriverTorqueModeStart + sourceMode * MODE_RETURN_EXTENDED_STRIDE;
  out.set(donorBytes.subarray(srcDrv, srcDrv + MODE_RETURN_EXTENDED_BYTES), dstDrv);
}

/** Copies per-mode sub_3E428 attack, strength, and 10-pt curve from another Drive Select slot. */
export function copyModeReturnSlot(
  rawBytes: Uint8Array,
  targetMode: DriveSelectMode,
  sourceMode: DriveSelectMode,
): Uint8Array {
  const out = new Uint8Array(rawBytes);
  copyModeReturnBytes(out, rawBytes, targetMode, sourceMode);
  return withRecalculatedTrailerCrc32(out);
}

/** Restores per-mode sub_3E428 attack, strength, and 10-pt curve directly from base stock without clipping. */
export function resetModeReturnFromBase(
  rawBytes: Uint8Array,
  baseBlock7102: Uint8Array,
  mode: DriveSelectMode,
): Uint8Array {
  const out = new Uint8Array(rawBytes);
  copyModeReturnBytes(out, baseBlock7102, mode, mode);
  return withRecalculatedTrailerCrc32(out);
}

/** Restores all global + per-mode chassis physics bytes from the base stock 7102 block without touching maps. */
export function resetChassisFeelFromBase(rawBytes: Uint8Array, baseBlock7102: Uint8Array): Uint8Array {
  const out = new Uint8Array(rawBytes);
  const ranges: [number, number][] = [
    [CHASSIS_OFFSETS.lpfAsilFloatStart, CHASSIS_OFFSETS.lpfAsilFloatEnd],
    [CHASSIS_OFFSETS.returnAttackModeStart, CHASSIS_OFFSETS.returnAttackModeEnd],
    [CHASSIS_OFFSETS.returnStrengthModeStart, CHASSIS_OFFSETS.returnStrengthModeEnd],
    [CHASSIS_OFFSETS.lpfDriverQ8Start, CHASSIS_OFFSETS.lpfDriverQ8End],
    [CHASSIS_OFFSETS.dampingT3Start, CHASSIS_OFFSETS.dampingT3End],
    [CHASSIS_OFFSETS.dampingT4Start, CHASSIS_OFFSETS.dampingT4End],
    [CHASSIS_OFFSETS.returnR2Start, CHASSIS_OFFSETS.returnR2End],
    [CHASSIS_OFFSETS.returnModeCurveStart, CHASSIS_OFFSETS.returnModeCurveEnd],
    [CHASSIS_OFFSETS.returnAngleDecayModeStart, CHASSIS_OFFSETS.returnAngleDecayModeEnd],
    [CHASSIS_OFFSETS.returnDriverTorqueModeStart, CHASSIS_OFFSETS.returnDriverTorqueModeEnd],
  ];
  for (const [start, end] of ranges) {
    out.set(baseBlock7102.subarray(start, end + 1), start);
  }
  return withRecalculatedTrailerCrc32(out);
}
