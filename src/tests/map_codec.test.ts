import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkSwCompatibility } from '../core/catalog/b9_8w0909144';
import {
  applyChassisFeelAxis,
  applyMasterChassisFeel,
  applyModeReturnAxis,
  applyRs5FactoryChassis,
  applySplitDriveSelectChassis,
  readChassisFeel,
  resetChassisFeelFromBase,
} from '../core/chassisFeel';
import { readF32LE, readU16LE, withRecalculatedTrailerCrc32, writeU16LE } from '../core/crc32';
import {
  diffBlocks7102,
  evaluateAsilSafety,
  parse7102,
  writeCurveCellY,
  writeModeGain,
} from '../core/mapCodec';
import { exportEditedArtifact, importOdisZipProfile, loadStockWorkspace } from '../core/packageService';
import { applyPresetRecipe } from '../core/presets';
import {
  applyParkingAndHighwayWeight,
  evaluateDetailedSafety,
  readAsilSpeedEnvelope,
  SAFE_LIMITS,
} from '../core/safetyLimits';
import { copyModeFromDonor, scaleLayerMode } from '../core/transforms';

const fwRoot = join(process.cwd(), 'firmwares/unpacked_rh850');
const s4BinPath = join(process.cwd(), 'datasets/decoded_bins/X0411/B9_S4_8W0_0842_7102_TOEM.bin');
const rs5BinPath = join(process.cwd(), 'datasets/decoded_bins/X0411/B9_RS5_8W2_0848_7102_TOEM.bin');

describe('7102 mapCodec, Drive Select, ASIL-D and SW compatibility', () => {
  it('reads curve14 (24x14) and curve10 (24x10) with verified speed axes and gains', () => {
    const ws = loadStockWorkspace('a5_0853');
    const parsed = parse7102(ws.baseBlock7102);

    expect(parsed.curve14).toHaveLength(24);
    expect(parsed.curve10).toHaveLength(24);
    expect(parsed.curve14SpeedsKmh).toEqual([0, 15, 40, 68, 100, 135, 180, 250]);
    expect(parsed.curve10SpeedsKmh).toEqual([0, 6, 21, 40, 70, 102, 148, 220]);
    expect(parsed.modeGains.curve10).toEqual([128, 124, 120]);
    expect(parsed.modeGains.curve14).toEqual([128, 128, 128]);

    // Band 0 of curve10 is all zeros, whereas Band 0 of curve14 is active at 0 km/h
    expect(parsed.curve10[0].y.every((v) => v === 0)).toBe(true);
    expect(parsed.curve14[0].y[13]).toBe(5632);
  });

  it('edits only targeted Drive Select mode without corrupting sibling modes', () => {
    const ws = loadStockWorkspace('a5_0853');
    const stock = parse7102(ws.baseBlock7102);

    // Edit Dynamic (mode 2) only on curve14
    const mod = scaleLayerMode(ws.baseBlock7102, 'curve14', 2, 0.85);
    const parsedMod = parse7102(mod);

    // Comfort (mode 0) and Auto (mode 1) remain untouched
    expect(parsedMod.curve14[0].y).toEqual(stock.curve14[0].y);
    expect(parsedMod.curve14[1].y).toEqual(stock.curve14[1].y);
    // Dynamic (mode 2) changed
    expect(parsedMod.curve14[2].y[13]).toBe(Math.round(5632 * 0.85));

    // Edit a single cell and mode gain
    const mod2 = writeCurveCellY(mod, 'curve10', 3, 5, 1999);
    const mod3 = writeModeGain(mod2, 'curve14', 2, 120);
    const parsedMod3 = parse7102(mod3);
    expect(parsedMod3.curve10[3].y[5]).toBe(1999);
    expect(parsedMod3.modeGains.curve14[2]).toBe(120);
    expect(parsedMod3.trailerCrcValid).toBe(true);

    const diff = diffBlocks7102(mod3, ws.baseBlock7102);
    expect(diff.curve14ChangedCells).toBeGreaterThan(0);
    expect(diff.curve10ChangedCells).toBe(1);
    expect(diff.gainsChanged).toBe(1);
    expect(diff.otherOffsets).toEqual([]);
  });

  it('copies donor Dynamic curve14 into Comfort slot with fixed X-axis interpolation', () => {
    const a5 = loadStockWorkspace('a5_0853');
    const rspp = applyPresetRecipe(a5.baseBlock7102, a5.baseBlock7102, 'rs_pp', 2, 'all_modes', {
      asStock7102: a5.baseBlock7102,
    });
    const merged = copyModeFromDonor(a5.baseBlock7102, rspp, 0, 2, 'curve14');
    const parsedStock = parse7102(a5.baseBlock7102);
    const parsedMerged = parse7102(merged);
    const parsedRspp = parse7102(rspp);
    // Target Comfort X-axis stays locked to 0853 Comfort; Y is interpolated from RS++ Dynamic
    expect(parsedMerged.curve14[0].x).toEqual(parsedStock.curve14[0].x);
    expect(parsedMerged.curve14[0].y[0]).toBe(0);
    // At shared X=256 (p1), interpolated Y equals RS++ Dynamic Y at X=256 exactly
    expect(parsedMerged.curve14[0].y[1]).toBe(parsedRspp.curve14[2].y[1]);
    expect(diffBlocks7102(merged, a5.baseBlock7102).otherOffsets).toEqual([]);
    expect(evaluateAsilSafety(parsedMerged, parsedStock).severity).toBe('danger');
  });

  it('correctly warns on G/0409, D/0405, F/0407 and approves H/0410 & J/0411', () => {
    expect(checkSwCompatibility('8W0909144J 0411').status).toBe('compatible');
    expect(checkSwCompatibility('8W0909144H 0410').status).toBe('compatible');
    expect(checkSwCompatibility('8W0909144G 0409').status).toBe('upgrade_required');
    expect(checkSwCompatibility('0405').status).toBe('incompatible');
    expect(checkSwCompatibility('0407').status).toBe('incompatible');
    expect(checkSwCompatibility('1181').status).toBe('incompatible');
    expect(checkSwCompatibility('0409 / 0411').status).toBe('unknown');
    expect(checkSwCompatibility('04110').status).toBe('unknown');

    // Reject a mis-shifted G0409 embedded image if passed raw to parse7102
    const gPath = join(fwRoot, 'FL_8W0909144G_0409_FULL.bin');
    if (existsSync(gPath)) {
      const fwG = readFileSync(gPath);
      const fake7102 = new Uint8Array(8192);
      fake7102.set(fwG.subarray(0x0d4000, 0x0d5ff0), 16);
      expect(() => parse7102(fake7102)).toThrow();
    }
  });

  it('tunes Rolls-Royce Cruiser <-> Track Sport chassis levers with ASIL-D LPF sync & clean diff', () => {
    const a5 = loadStockWorkspace('a5_0853');
    const stockFeel = readChassisFeel(a5.baseBlock7102);
    expect(stockFeel.masterScore).toBe(0);
    expect(stockFeel.lpfMovingQ8).toBe(128);
    expect(stockFeel.lpfAsilSyncValid).toBe(true);

    // Rolls-Royce Cruiser (-100)
    const royce = applyMasterChassisFeel(a5.baseBlock7102, -100);
    const royceFeel = readChassisFeel(royce);
    expect(royceFeel.masterScore).toBe(-100);
    expect(royceFeel.lpfMovingQ8).toBe(72);
    expect(royceFeel.lpfAsilSyncValid).toBe(true);
    expect(readU16LE(royce, 0x0262)).toBe(256); // standstill instant
    expect(readF32LE(royce, 0x0090)).toBeCloseTo(1.0, 5);
    expect(readF32LE(royce, 0x0094)).toBeCloseTo(72 / 256, 5);
    expect(parse7102(royce).trailerCrcValid).toBe(true);

    const diffRoyce = diffBlocks7102(royce, a5.baseBlock7102);
    expect(diffRoyce.curve14ChangedCells).toBe(0);
    expect(diffRoyce.curve10ChangedCells).toBe(0);
    expect(diffRoyce.chassisChangedBytes).toBeGreaterThan(0);
    expect(diffRoyce.otherOffsets).toEqual([]);

    // Track Sport (+100) + Master ZDC FRF round-trip
    const track = applyMasterChassisFeel(a5.baseBlock7102, 100);
    const trackFeel = readChassisFeel(track);
    expect(trackFeel.masterScore).toBe(100);
    expect(trackFeel.lpfMovingQ8).toBe(224);
    expect(trackFeel.lpfAsilSyncValid).toBe(true);
    expect(readF32LE(track, 0x009c)).toBeCloseTo(224 / 256, 5);

    const zipArtifact = exportEditedArtifact(a5, track, 'odis_zip', 'track_feel');
    const reimported = importOdisZipProfile(zipArtifact.fileName, zipArtifact.bytes);
    expect(readChassisFeel(reimported.block7102Bytes).masterScore).toBe(100);

    // Individual axis tweak + factory RS5 chassis + reset to Master stock
    const mixed = applyChassisFeelAxis(royce, 'activeReturn', 80);
    expect(readChassisFeel(mixed).roadFilterScore).toBe(-100);
    expect(readChassisFeel(mixed).activeReturnScore).toBe(80);

    const rs5Chassis = applyRs5FactoryChassis(a5.baseBlock7102);
    expect(readU16LE(rs5Chassis, 0x0b16)).toBe(185); // RS5 halved T3 mid damping (y[2])
    expect(readU16LE(rs5Chassis, 0x01e2)).toBe(287); // RS5 Comfort attack
    expect(readU16LE(rs5Chassis, 0x01ec)).toBe(52); // RS5 Dynamic return strength
    expect(readU16LE(rs5Chassis, 0x0bd8)).toBe(425); // RS5 Dynamic speed return (y[1])
    if (existsSync(rs5BinPath)) {
      const rs5Orig = new Uint8Array(readFileSync(rs5BinPath));
      expect(readU16LE(rs5Chassis, 0x0b16)).toBe(readU16LE(rs5Orig, 0x0b16));
      expect(readU16LE(rs5Chassis, 0x01e2)).toBe(readU16LE(rs5Orig, 0x01e2));
      expect(readU16LE(rs5Chassis, 0x01ec)).toBe(readU16LE(rs5Orig, 0x01ec));
      expect(readU16LE(rs5Chassis, 0x0bd8)).toBe(readU16LE(rs5Orig, 0x0bd8));
    }

    // Per-Drive-Select isolation: editing Comfort (0) does NOT modify Auto (1) or Dynamic (2)
    const cRoyce = applyModeReturnAxis(a5.baseBlock7102, 0, 'returnStrength', -100);
    const cRoyceFeel = readChassisFeel(cRoyce);
    expect(cRoyceFeel.modeReturns[0].returnStrengthScore).toBe(-100);
    expect(cRoyceFeel.modeReturns[1].returnStrengthScore).toBe(0);
    expect(cRoyceFeel.modeReturns[2].returnStrengthScore).toBe(0);

    // Split Drive Select preset: Comfort=-100 (Rolls), Auto=0 (OEM), Dynamic=+100 (Track)
    const split = applySplitDriveSelectChassis(a5.baseBlock7102);
    const splitFeel = readChassisFeel(split);
    expect(splitFeel.modeReturns[0].returnStrengthScore).toBe(-100);
    expect(splitFeel.modeReturns[0].returnAttackScore).toBe(-100);
    expect(splitFeel.modeReturns[1].returnStrengthScore).toBe(0);
    expect(splitFeel.modeReturns[2].returnStrengthScore).toBe(100);
    expect(splitFeel.modeReturns[2].returnAttackScore).toBe(100);
    expect(diffBlocks7102(split, a5.baseBlock7102).otherOffsets).toEqual([]);

    const restored = resetChassisFeelFromBase(mixed, a5.baseBlock7102);
    expect(diffBlocks7102(restored, a5.baseBlock7102).totalChangedBytes).toBe(0);

    // Applying neutral returnStrength (score 0) to S4 Dynamic preserves 1034 tail byte-for-byte
    if (existsSync(s4BinPath)) {
      const s4Bin = new Uint8Array(readFileSync(s4BinPath));
      const neutralS4Dyn = applyModeReturnAxis(s4Bin, 2, 'returnStrength', 0);
      expect(diffBlocks7102(neutralS4Dyn, s4Bin).totalChangedBytes).toBe(0);
    }
  });

  it('enforces hardware-verified ASIL-D limits, speed envelopes, and Cockpit Park/Hwy bounds', () => {
    const a5 = loadStockWorkspace('a5_0853');

    const envA5 = readAsilSpeedEnvelope(a5.baseBlock7102);
    expect(envA5.speedsKmh).toEqual([0, 12, 90, 250]);
    expect(envA5.maxMotorNm.map((v) => Number(v.toFixed(2)))).toEqual([7.5, 6.0, 5.1, 4.5]);

    if (existsSync(rs5BinPath)) {
      const rs5Bin = new Uint8Array(readFileSync(rs5BinPath));
      const envRs5 = readAsilSpeedEnvelope(rs5Bin);
      expect(envRs5.maxMotorNm.map((v) => Number(v.toFixed(3)))).toEqual([7.5, 5.9, 4.575, 4.375]);
    }

    // Parking/Highway helper preserves point 0 = 0, clamps bounds, and has zero cross-bleed when changed sequentially
    const parkSet = applyParkingAndHighwayWeight(a5.baseBlock7102, a5.baseBlock7102, 2, 25, 0, 'park');
    const parkThenHwy = applyParkingAndHighwayWeight(parkSet, a5.baseBlock7102, 2, 0, -30, 'hwy');
    const pMod = parse7102(parkThenHwy);
    expect(pMod.curve14[2].y[0]).toBe(0);
    // Band 0 stays at +25% even after changing highway to -30%
    expect(pMod.curve14[2].y[13]).toBe(Math.round(5632 * 1.25));
    expect(pMod.curve14[2 + 7 * 3].y[13]).toBeLessThan(parse7102(a5.baseBlock7102).curve14[2 + 7 * 3].y[13]);

    // Reject out-of-bounds rowIndex and enforce curve14 hardMaxY = 7168
    expect(() => writeCurveCellY(a5.baseBlock7102, 'curve14', 24, 0, 100)).toThrow();
    const maxClamped = writeCurveCellY(a5.baseBlock7102, 'curve14', 2, 13, 9999);
    expect(parse7102(maxClamped).curve14[2].y[13]).toBe(SAFE_LIMITS.curve14.hardClampQ10);

    const stockParsed = parse7102(a5.baseBlock7102);
    // Catch zero-point violation in curve14
    const badZero = writeCurveCellY(a5.baseBlock7102, 'curve14', 2, 0, 120);
    const badZeroReport = evaluateDetailedSafety(parse7102(badZero), stockParsed, 2);
    expect(badZeroReport.overall.severity).toBe('danger');
    expect(badZeroReport.violations.some((v) => v.code === 'c14_zero_point')).toBe(true);

    // Earlier soft gain warning in Comfort must NOT hide hard danger gain in Dynamic
    const softPlusHard = writeModeGain(
      writeModeGain(a5.baseBlock7102, 'curve10', 0, 107),
      'curve10',
      2,
      210,
    );
    const badGainReport = evaluateDetailedSafety(parse7102(softPlusHard), stockParsed, 2);
    expect(badGainReport.overall.severity).toBe('danger');
    expect(badGainReport.violations.some((v) => v.code === 'mode_gain_hard')).toBe(true);

    // Non-finite ASIL float must evaluate danger (never ok)
    const nanModel = new Uint8Array(a5.baseBlock7102);
    nanModel.set([0x00, 0x00, 0xc0, 0x7f], 0x003c); // float NaN
    const nanReport = evaluateDetailedSafety(parse7102(nanModel), stockParsed, 2);
    expect(nanReport.overall.severity).toBe('danger');
    expect(nanReport.violations.some((v) => v.code === 'asil_invalid_model')).toBe(true);

    // Catch ASIL LPF float desync when 0x0264/68 differs from 0x0094/9C
    const desynced = new Uint8Array(a5.baseBlock7102);
    desynced[0x0264] = 200;
    const desyncReport = evaluateDetailedSafety(parse7102(desynced), stockParsed, 2);
    expect(desyncReport.overall.severity).toBe('danger');
    expect(desyncReport.violations.some((v) => v.code === 'asil_lpf_desync')).toBe(true);

    // Copying curve14 from Dynamic into Comfort/Auto (including X axes) must not flag unknown bytes
    const copiedToComfortAndAuto = copyModeFromDonor(
      copyModeFromDonor(a5.baseBlock7102, a5.baseBlock7102, 0, 2, 'curve14'),
      a5.baseBlock7102,
      1,
      2,
      'curve14',
    );
    expect(diffBlocks7102(copiedToComfortAndAuto, a5.baseBlock7102).otherOffsets).toEqual([]);

    // Master boilerplate passes cleanly with severity === 'ok' and zero violations
    const report = evaluateDetailedSafety(stockParsed, stockParsed, 2);
    expect(report.overall.severity).toBe('ok');
    expect(report.violations).toEqual([]);

    // P0-2: Tampered ASIL threshold/envelope/clamps with valid CRC must be flagged danger (never "ok")
    const tampered = new Uint8Array(a5.baseBlock7102);
    const dv = new DataView(tampered.buffer);
    dv.setFloat32(0x003c, 5.0, true); // 5.0 Nm diff threshold
    dv.setFloat32(0x03dc, 50.0, true); // 50 Nm envelope
    writeU16LE(tampered, 0x00d6, 0x7fff); // curve14 clamp
    const tamperedSigned = withRecalculatedTrailerCrc32(tampered);
    const tamperedReport = evaluateDetailedSafety(parse7102(tamperedSigned), stockParsed, 2);
    expect(tamperedReport.overall.severity).toBe('danger');
    expect(tamperedReport.violations.some((v) => v.code === 'asil_params_tampered')).toBe(true);

    // P0-2: Unknown byte modified outside maps/chassis must also flag danger
    const unknownEdit = new Uint8Array(a5.baseBlock7102);
    unknownEdit[0x0100] ^= 0x55;
    const unknownReport = evaluateDetailedSafety(
      parse7102(withRecalculatedTrailerCrc32(unknownEdit)),
      stockParsed,
      2,
    );
    expect(unknownReport.overall.severity).toBe('danger');
    expect(unknownReport.violations.some((v) => v.code === 'unknown_bytes_modified')).toBe(true);

    // P1-2: Exceeding ASIL speed-torque ceiling (curve14 x1.39) must be danger (asil_speed_ceiling)
    const overCeiling = scaleLayerMode(a5.baseBlock7102, 'curve14', 'all', 1.39);
    const ceilingReport = evaluateDetailedSafety(parse7102(overCeiling), stockParsed, 2);
    expect(ceilingReport.overall.severity).toBe('danger');
    expect(ceilingReport.violations.some((v) => v.code === 'asil_speed_ceiling' && v.severity === 'danger')).toBe(true);

    // P1-3: High modeGain (255) must not hallucinate >5.50 Nm from a 5.50 Nm curve14 table under X-scaling
    const highGain = writeModeGain(a5.baseBlock7102, 'curve14', 2, 255);
    const highGainReport = evaluateDetailedSafety(parse7102(highGain), stockParsed, 2);
    expect(highGainReport.bandEditedPeakNm[0]).toBeLessThanOrEqual(5.5);
    expect(highGainReport.overall.severity).toBe('danger');
    expect(highGainReport.violations.some((v) => v.code === 'mode_gain_hard')).toBe(true);

    // P2: Non-zero curve10 at 0 km/h must be danger (c10_band0)
    const badC10 = writeCurveCellY(a5.baseBlock7102, 'curve10', 2, 5, 250);
    const badC10Report = evaluateDetailedSafety(parse7102(badC10), stockParsed, 2);
    expect(badC10Report.overall.severity).toBe('danger');
    expect(badC10Report.violations.some((v) => v.code === 'c10_band0' && v.severity === 'danger')).toBe(true);

    // P2: Low R2 active return floor (< 256) must be flagged
    const lowR2 = new Uint8Array(a5.baseBlock7102);
    writeU16LE(lowR2, 0x0b4e + 6 * 2, 180);
    const lowR2Report = evaluateDetailedSafety(
      parse7102(withRecalculatedTrailerCrc32(lowR2)),
      stockParsed,
      2,
    );
    expect(lowR2Report.violations.some((v) => v.code === 'return_r2_floor')).toBe(true);
  });
});
