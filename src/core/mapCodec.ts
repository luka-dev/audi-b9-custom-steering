import { B9_8W0909144_PROFILE } from './catalog/b9_8w0909144';
import { isChassisFeelOffset } from './chassisFeel';
import {
  formatHex16,
  readF32LE,
  readU16LE,
  verifyTrailerCrc32,
  withRecalculatedTrailerCrc32,
  writeU16LE,
} from './crc32';
import { evaluateDetailedSafety } from './safetyLimits';
import type {
  AsilSafetyWarning,
  BlockDiffSummary,
  CurveLayerId,
  CurveRow,
  CurveTableSpec,
  DriveSelectMode,
  Parsed7102,
  PlatformProfile,
} from './types';

function readCurveTable(
  bytes: Uint8Array,
  spec: CurveTableSpec,
): { rows: CurveRow[]; speedsKmh: number[] } {
  const speedsKmh: number[] = [];
  for (let b = 0; b < spec.speedBands; b++) {
    const rawSpeed = readU16LE(bytes, spec.speedAxisOffset + b * 2);
    speedsKmh.push(Math.round((rawSpeed / 64) * 10) / 10);
  }

  const rows: CurveRow[] = [];
  const totalRows = spec.speedBands * spec.modeCount;
  for (let rowIndex = 0; rowIndex < totalRows; rowIndex++) {
    const offset = spec.tableOffset + rowIndex * spec.strideBytes;
    const count = readU16LE(bytes, offset);
    if (count !== spec.pointCount) {
      throw new Error(
        `Unexpected ${spec.id} row ${rowIndex} count=${count} @ 0x${offset.toString(16)} (expected ${spec.pointCount}; likely wrong firmware layout such as 0405/0407/0409)`,
      );
    }

    const x: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < spec.pointCount; i++) {
      x.push(readU16LE(bytes, offset + 2 + i * 2));
      y.push(readU16LE(bytes, offset + 2 + spec.pointCount * 2 + i * 2));
    }
    const pad = readU16LE(bytes, offset + spec.strideBytes - 2);
    const speedBand = Math.floor(rowIndex / spec.modeCount);
    const mode = (rowIndex % spec.modeCount) as DriveSelectMode;

    rows.push({
      rowIndex,
      speedBand,
      mode,
      speedKmh: speedsKmh[speedBand],
      offset,
      count,
      x,
      y,
      pad,
    });
  }

  return { rows, speedsKmh };
}

export function parse7102(
  rawBytes: Uint8Array,
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Parsed7102 {
  if (rawBytes.length !== profile.blockSize) {
    throw new Error(`Invalid 7102 size ${rawBytes.length} B (expected ${profile.blockSize} B)`);
  }

  const bytes = new Uint8Array(rawBytes);
  const c14 = readCurveTable(bytes, profile.layers.curve14);
  const c10 = readCurveTable(bytes, profile.layers.curve10);
  const trailer = verifyTrailerCrc32(bytes);

  return {
    bytes,
    datasetIdHex: formatHex16(readU16LE(bytes, profile.trailerOffset)),
    schemaHex: formatHex16(readU16LE(bytes, profile.trailerOffset + 2)),
    trailerCrcStored: trailer.stored,
    trailerCrcComputed: trailer.computed,
    trailerCrcValid: trailer.valid,
    curve14: c14.rows,
    curve10: c10.rows,
    curve14SpeedsKmh: c14.speedsKmh,
    curve10SpeedsKmh: c10.speedsKmh,
    modeGains: {
      curve10: [
        bytes[profile.layers.curve10.gainByteOffset],
        bytes[profile.layers.curve10.gainByteOffset + 1],
        bytes[profile.layers.curve10.gainByteOffset + 2],
      ],
      curve14: [
        bytes[profile.layers.curve14.gainByteOffset],
        bytes[profile.layers.curve14.gainByteOffset + 1],
        bytes[profile.layers.curve14.gainByteOffset + 2],
      ],
    },
    asilParams: {
      diffThresholdNm: readF32LE(bytes, profile.asilFloatOffsets.diffThreshold),
      maxLimitNm: readF32LE(bytes, profile.asilFloatOffsets.maxTorqueLimit),
    },
  };
}

export function writeCurveCellY(
  rawBytes: Uint8Array,
  layer: CurveLayerId,
  rowIndex: number,
  pointIndex: number,
  newValue: number,
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  if (rawBytes.length !== profile.blockSize) {
    throw new Error(`Invalid 7102 size ${rawBytes.length} B (expected ${profile.blockSize} B)`);
  }
  const spec = profile.layers[layer];
  const totalRows = spec.speedBands * spec.modeCount;
  if (!Number.isInteger(rowIndex) || rowIndex < 0 || rowIndex >= totalRows) {
    throw new Error(`Row index ${rowIndex} out of bounds for ${layer} (0..${totalRows - 1})`);
  }
  if (!Number.isInteger(pointIndex) || pointIndex < 0 || pointIndex >= spec.pointCount) {
    throw new Error(`Point index ${pointIndex} out of bounds for ${layer}`);
  }
  if (!Number.isFinite(newValue)) {
    throw new Error(`Invalid non-finite cell value for ${layer}`);
  }
  const out = new Uint8Array(rawBytes);
  const cellOffset =
    spec.tableOffset + rowIndex * spec.strideBytes + 2 + spec.pointCount * 2 + pointIndex * 2;
  const clamped = Math.max(0, Math.min(spec.hardMaxY, Math.round(newValue)));
  writeU16LE(out, cellOffset, clamped);
  return withRecalculatedTrailerCrc32(out);
}

/** Writes multiple curve Y cells in one pass with a single trailer CRC32 recalculation. */
export function writeCurveCellsBatch(
  rawBytes: Uint8Array,
  layer: CurveLayerId,
  edits: { rowIndex: number; pointIndex: number; value: number }[],
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  if (rawBytes.length !== profile.blockSize) {
    throw new Error(`Invalid 7102 size ${rawBytes.length} B (expected ${profile.blockSize} B)`);
  }
  if (edits.length === 0) return rawBytes;
  const spec = profile.layers[layer];
  const totalRows = spec.speedBands * spec.modeCount;
  const out = new Uint8Array(rawBytes);
  let changed = false;

  for (const edit of edits) {
    if (!Number.isInteger(edit.rowIndex) || edit.rowIndex < 0 || edit.rowIndex >= totalRows) {
      throw new Error(`Row index ${edit.rowIndex} out of bounds for ${layer} (0..${totalRows - 1})`);
    }
    if (!Number.isInteger(edit.pointIndex) || edit.pointIndex < 0 || edit.pointIndex >= spec.pointCount) {
      throw new Error(`Point index ${edit.pointIndex} out of bounds for ${layer}`);
    }
    if (!Number.isFinite(edit.value)) {
      throw new Error(`Invalid non-finite cell value for ${layer}`);
    }
    const cellOffset =
      spec.tableOffset +
      edit.rowIndex * spec.strideBytes +
      2 +
      spec.pointCount * 2 +
      edit.pointIndex * 2;
    const clamped = Math.max(0, Math.min(spec.hardMaxY, Math.round(edit.value)));
    if (readU16LE(out, cellOffset) !== clamped) {
      writeU16LE(out, cellOffset, clamped);
      changed = true;
    }
  }

  return changed ? withRecalculatedTrailerCrc32(out) : rawBytes;
}

export function writeModeGain(
  rawBytes: Uint8Array,
  layer: CurveLayerId,
  mode: DriveSelectMode,
  value: number,
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): Uint8Array {
  if (rawBytes.length !== profile.blockSize) {
    throw new Error(`Invalid 7102 size ${rawBytes.length} B (expected ${profile.blockSize} B)`);
  }
  if (!Number.isFinite(value)) {
    throw new Error(`Invalid non-finite mode gain value for ${layer}`);
  }
  const out = new Uint8Array(rawBytes);
  const clamped = Math.max(1, Math.min(255, Math.round(value)));
  out[profile.layers[layer].gainByteOffset + mode] = clamped;
  return withRecalculatedTrailerCrc32(out);
}

export function evaluateAsilSafety(
  edited: Parsed7102,
  stock: Parsed7102,
): AsilSafetyWarning {
  return evaluateDetailedSafety(edited, stock).overall;
}

export function diffBlocks7102(
  edited: Uint8Array,
  stock: Uint8Array,
  profile: PlatformProfile = B9_8W0909144_PROFILE,
): BlockDiffSummary {
  const c14Spec = profile.layers.curve14;
  const c10Spec = profile.layers.curve10;
  let totalChangedBytes = 0;
  let chassisChangedBytes = 0;
  const otherOffsets: number[] = [];
  const dataLimit = profile.blockSize - 4; // exclude CRC trailer from diff byte count

  const isYCellByte = (offset: number, spec: PlatformProfile['layers']['curve14']): boolean => {
    const end = spec.tableOffset + spec.speedBands * spec.modeCount * spec.strideBytes;
    if (offset < spec.tableOffset || offset >= end) return false;
    const withinRow = (offset - spec.tableOffset) % spec.strideBytes;
    const yStart = 2 + spec.pointCount * 2;
    const yEnd = yStart + spec.pointCount * 2;
    return withinRow >= yStart && withinRow < yEnd;
  };

  for (let i = 0; i < dataLimit; i++) {
    if (edited[i] !== stock[i]) {
      totalChangedBytes++;
      const inC14 = isYCellByte(i, c14Spec);
      const inC10 = isYCellByte(i, c10Spec);
      const inGains = i >= 0x02cb && i <= 0x02d0;
      const inChassis = isChassisFeelOffset(i);
      if (inChassis) {
        chassisChangedBytes++;
      } else if (!inC14 && !inC10 && !inGains) {
        otherOffsets.push(i);
      }
    }
  }

  let curve14ChangedCells = 0;
  for (let r = 0; r < c14Spec.speedBands * c14Spec.modeCount; r++) {
    for (let p = 0; p < c14Spec.pointCount; p++) {
      const off = c14Spec.tableOffset + r * c14Spec.strideBytes + 2 + c14Spec.pointCount * 2 + p * 2;
      if (readU16LE(edited, off) !== readU16LE(stock, off)) curve14ChangedCells++;
    }
  }

  let curve10ChangedCells = 0;
  for (let r = 0; r < c10Spec.speedBands * c10Spec.modeCount; r++) {
    for (let p = 0; p < c10Spec.pointCount; p++) {
      const off = c10Spec.tableOffset + r * c10Spec.strideBytes + 2 + c10Spec.pointCount * 2 + p * 2;
      if (readU16LE(edited, off) !== readU16LE(stock, off)) curve10ChangedCells++;
    }
  }

  let gainsChanged = 0;
  for (let g = 0x02cb; g <= 0x02d0; g++) {
    if (edited[g] !== stock[g]) gainsChanged++;
  }

  return {
    totalChangedBytes,
    curve14ChangedCells,
    curve10ChangedCells,
    gainsChanged,
    chassisChangedBytes,
    otherOffsets,
  };
}
