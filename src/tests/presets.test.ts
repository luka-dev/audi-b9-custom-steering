import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { copyModeReturnSlot, readChassisFeel } from '../core/chassisFeel';
import { crc32, verifyTrailerCrc32 } from '../core/crc32';
import { parse7102 } from '../core/mapCodec';
import { getBlankMasterBase7102, loadStockWorkspace } from '../core/packageService';
import {
  CUSTOM_PRESET_LIST,
  applyPresetRecipe,
  hydrateAsStockFromBoilerplate,
  type QuickRecipeId,
} from '../core/presets';
import { applyParkingAndHighwayWeight, evaluateDetailedSafety } from '../core/safetyLimits';
import { copyModeFromDonor } from '../core/transforms';
import type { DriveSelectMode } from '../core/types';

describe('OEM & Custom Steering Presets', () => {
  const asStock = loadStockWorkspace('a5_0853').baseBlock7102;
  const parsedBase = parse7102(asStock);

  it('builds A/S Stock, RS Spec, and custom presets from an empty Y=0 ZDC boilerplate and matches OEM 0853 byte-for-byte', () => {
    const blank = getBlankMasterBase7102();
    expect(verifyTrailerCrc32(blank).valid).toBe(true);
    const parsedBlank = parse7102(blank);
    expect(parsedBlank.curve14.every((r) => r.y.every((v) => v === 0))).toBe(true);
    expect(parsedBlank.curve10.every((r) => r.y.every((v) => v === 0))).toBe(true);

    const hydrated = hydrateAsStockFromBoilerplate(blank);
    expect(hydrated).toEqual(asStock);

    const asFromBlank = applyPresetRecipe(blank, blank, 'as_4_5_stock', 0, 'all_modes', {
      asStock7102: blank,
    });
    expect(asFromBlank).toEqual(asStock);

    const rsFromBlank = applyPresetRecipe(blank, blank, 'rs_stock', 0, 'all_modes', {
      asStock7102: blank,
    });
    const rsFromHydrated = applyPresetRecipe(asStock, asStock, 'rs_stock', 0, 'all_modes', {
      asStock7102: asStock,
    });
    expect(rsFromBlank).toEqual(rsFromHydrated);

    const origPath = join(
      process.cwd(),
      'datasets/decoded_bins/X0411/B9_A5_8W2_0853_7102_TOEM.bin',
    );
    if (existsSync(origPath)) {
      expect(hydrated).toEqual(new Uint8Array(readFileSync(origPath)));
    }
  });

  it('keeps standard custom presets green (ok) and RS++ strictly safe (warn, 0 violations, monotonic)', () => {
    expect(CUSTOM_PRESET_LIST.length).toBe(11);
    for (const meta of CUSTOM_PRESET_LIST) {
      const result = applyPresetRecipe(asStock, asStock, meta.id, 2, 'all_modes', {
        asStock7102: asStock,
      });
      expect(verifyTrailerCrc32(result).valid).toBe(true);
      const parsedEdited = parse7102(result);

      // Verify zero monotonicity inversions on both curve14 and curve10, and curve10 max <= 5800
      for (const row of parsedEdited.curve14) {
        for (let i = 0; i < row.y.length - 1; i++) {
          expect(row.y[i], `${meta.id} c14 m${row.mode} b${row.speedBand} p${i}`).toBeLessThanOrEqual(
            row.y[i + 1],
          );
        }
      }
      for (const row of parsedEdited.curve10) {
        for (let i = 0; i < row.y.length - 1; i++) {
          expect(row.y[i], `${meta.id} c10 m${row.mode} b${row.speedBand} p${i}`).toBeLessThanOrEqual(
            row.y[i + 1],
          );
        }
        expect(Math.max(...row.y), `${meta.id} c10 ceiling`).toBeLessThanOrEqual(5800);
      }

      const expectedSeverity = meta.id === 'rs_pp' || meta.id === 'split_ds' ? 'warn' : 'ok';
      for (const mode of [0, 1, 2] as DriveSelectMode[]) {
        const report = evaluateDetailedSafety(parsedEdited, parsedBase, mode);
        expect(report.violations, `${meta.id} mode ${mode}`).toEqual([]);
        expect(report.overall.severity, `${meta.id} mode ${mode}`).toBe(expectedSeverity);
      }
    }
  });

  it('is sequence-invariant when applying a custom preset after RS Spec (always uses clean 0853 axes)', () => {
    const afterRs = applyPresetRecipe(asStock, asStock, 'rs_stock', 2, 'all_modes', {
      asStock7102: asStock,
    });
    for (const meta of CUSTOM_PRESET_LIST) {
      const direct = applyPresetRecipe(asStock, asStock, meta.id, 2, 'all_modes', {
        asStock7102: asStock,
      });
      const viaRs = applyPresetRecipe(afterRs, asStock, meta.id, 2, 'all_modes', {
        asStock7102: asStock,
      });
      expect(viaRs, `sequence drift after RS Spec for ${meta.id}`).toEqual(direct);
    }
  });

  it('restores exact stock bytes on as_4_5_stock (all_modes and single-mode Dynamic return)', () => {
    const dynReturnSafe = applyPresetRecipe(asStock, asStock, 'as_4_5_stock', 2, 'current_mode', {
      asStock7102: asStock,
    });
    expect(dynReturnSafe).toEqual(asStock);
  });

  it('builds genuine Audi RS5 0848 spec with ok / zero violations and preserves column shape on Park nudge', () => {
    const rsResult = applyPresetRecipe(asStock, asStock, 'rs_stock', 2, 'all_modes', {
      asStock7102: asStock,
    });
    expect(verifyTrailerCrc32(rsResult).valid).toBe(true);
    const rs0848Path = join(
      process.cwd(),
      'datasets/decoded_bins/X0411/B9_RS5_8W2_0848_7102_TOEM.bin',
    );
    if (existsSync(rs0848Path)) {
      expect(rsResult).toEqual(new Uint8Array(readFileSync(rs0848Path)));
    }
    const parsedRs = parse7102(rsResult);
    expect(parsedRs.modeGains.curve10).toEqual([128, 128, 128]);
    expect(parsedRs.modeGains.curve14).toEqual([128, 128, 128]);
    for (const mode of [0, 1, 2] as DriveSelectMode[]) {
      const report = evaluateDetailedSafety(parsedRs, parsedBase, mode);
      expect(report.violations, `rs_stock m${mode}`).toEqual([]);
      expect(report.overall.severity, `rs_stock m${mode}`).toBe('ok');
    }

    // Applying RS Stock to a SINGLE Drive Select mode must also stay ok with 0 violations
    for (const targetMode of [0, 1, 2] as DriveSelectMode[]) {
      const singleRs = applyPresetRecipe(asStock, asStock, 'rs_stock', targetMode, 'current_mode', {
        asStock7102: asStock,
      });
      const parsedSingleRs = parse7102(singleRs);
      const report = evaluateDetailedSafety(parsedSingleRs, parsedBase, targetMode);
      expect(report.violations, `single-mode rs_stock m${targetMode}`).toEqual([]);
      expect(report.overall.severity, `single-mode rs_stock m${targetMode}`).toBe('ok');
    }

    // Applying Porsche 911 then nudging Park +4% preserves relative column shape (ratio p6 vs p13)
    const porsche = applyPresetRecipe(asStock, asStock, 'porsche_911', 2, 'all_modes', {
      asStock7102: asStock,
    });
    const nudged = applyParkingAndHighwayWeight(porsche, asStock, 2, 4, 0, 'park');
    const pRowBefore = parse7102(porsche).curve14[2].y;
    const pRowAfter = parse7102(nudged).curve14[2].y;
    const ratioBefore = pRowBefore[6] / pRowBefore[13];
    const ratioAfter = pRowAfter[6] / pRowAfter[13];
    expect(Math.abs(ratioAfter - ratioBefore)).toBeLessThan(0.01);
  });

  it('produces 13 genuinely distinct binary outputs across A/S Stock, RS Spec, and all 11 custom presets', () => {
    const ids: QuickRecipeId[] = [
      'as_4_5_stock',
      'rs_stock',
      ...CUSTOM_PRESET_LIST.map((p) => p.id),
    ];
    const seenCrcs = new Set<number>();
    for (const id of ids) {
      const out = applyPresetRecipe(asStock, asStock, id, 2, 'all_modes', {
        asStock7102: asStock,
      });
      const sum = crc32(out.subarray(0, out.length - 4));
      expect(seenCrcs.has(sum), `duplicate preset payload CRC for ${id}`).toBe(false);
      seenCrcs.add(sum);
    }
    expect(seenCrcs.size).toBe(13);
  });

  it('copies maps, gains, and return scalars from a sibling Drive Select slot with fixed X-axes cleanly', () => {
    const split = applyPresetRecipe(asStock, asStock, 'split_ds', 1, 'all_modes', {
      asStock7102: asStock,
    });
    const copied = copyModeReturnSlot(
      copyModeFromDonor(split, split, 1, 2, 'both'),
      1,
      2,
    );
    expect(verifyTrailerCrc32(copied).valid).toBe(true);
    const parsed = parse7102(copied);
    expect(parsed.modeGains.curve14[1]).toBe(parsed.modeGains.curve14[2]);
    expect(parsed.modeGains.curve10[1]).toBe(parsed.modeGains.curve10[2]);
    // X-axes in Auto remain locked to stock Auto X-axes while Y tracks Dynamic curve
    const copiedC14Row = parsed.curve14.find((r) => r.mode === 1 && r.speedBand === 5)!;
    const stockAutoRow = parsedBase.curve14.find((r) => r.mode === 1 && r.speedBand === 5)!;
    expect(copiedC14Row.x).toEqual(stockAutoRow.x);
    expect(copiedC14Row.y[1]).toBeGreaterThan(0);
    // Zero non-Y X-axis drift in curve14 / curve10
    expect(
      copiedC14Row.x.every((v, idx) => v === stockAutoRow.x[idx]),
    ).toBe(true);
    const feel = readChassisFeel(copied);
    expect(feel.modeReturns[1].returnStrengthGain).toBe(feel.modeReturns[2].returnStrengthGain);
    expect(feel.modeReturns[1].returnAttackGain).toBe(feel.modeReturns[2].returnAttackGain);
    // Verify extended sub_3E428 per-mode tables (0x0BEC & 0x0CAC, stride 0x40, 62B) also copied from slot 2 -> 1
    expect(copied.slice(0x0bec + 1 * 0x40, 0x0bec + 1 * 0x40 + 62)).toEqual(
      copied.slice(0x0bec + 2 * 0x40, 0x0bec + 2 * 0x40 + 62),
    );
    expect(copied.slice(0x0cac + 1 * 0x40, 0x0cac + 1 * 0x40 + 62)).toEqual(
      copied.slice(0x0cac + 2 * 0x40, 0x0cac + 2 * 0x40 + 62),
    );
  });

  it('keeps highway bands 5..7 untouched when nudging park weight on RS5 0848 and flags RS modeGain inflation', () => {
    const rsResult = applyPresetRecipe(asStock, asStock, 'rs_stock', 2, 'all_modes', {
      asStock7102: asStock,
    });
    const rsZeroPark = applyParkingAndHighwayWeight(rsResult, asStock, 2, 0, 0, 'park');
    const rsPark = applyParkingAndHighwayWeight(rsResult, asStock, 2, -6, 0, 'park');
    const rsParkVsRsBase = applyParkingAndHighwayWeight(rsResult, rsResult, 2, -6, 0, 'park');
    const parsedBefore = parse7102(rsResult);
    const parsedZeroPark = parse7102(rsZeroPark);
    const parsedAfter = parse7102(rsPark);
    const parsedAfterRsBase = parse7102(rsParkVsRsBase);

    for (const band of [5, 6, 7]) {
      const rowBefore = parsedBefore.curve14.find((r) => r.mode === 2 && r.speedBand === band)!;
      const rowAfter = parsedAfter.curve14.find((r) => r.mode === 2 && r.speedBand === band)!;
      expect(rowAfter.x).toEqual(rowBefore.x);
      expect(rowAfter.y).toEqual(rowBefore.y);
    }
    const parkRowBefore = parsedBefore.curve14.find((r) => r.mode === 2 && r.speedBand === 0)!;
    const parkRowZeroBase = parsedZeroPark.curve14.find((r) => r.mode === 2 && r.speedBand === 0)!;
    const parkRowAfter = parsedAfter.curve14.find((r) => r.mode === 2 && r.speedBand === 0)!;
    const parkRowAfterRsBase = parsedAfterRsBase.curve14.find((r) => r.mode === 2 && r.speedBand === 0)!;
    expect(parkRowAfter.y[8]).toBeLessThan(parkRowZeroBase.y[8]);
    expect(parkRowAfterRsBase.y[8]).toBeLessThan(parkRowBefore.y[8]);

    // Inflating modeGain on RS5 0848 (128 -> 148) must NOT be exempted as stock RS5
    const baselineReport = evaluateDetailedSafety(parsedBefore, parsedBase, 2);
    // Warm operating temp (>=20..23°C): 0 km/h peak equals true 5.50 Nm (not 0x0DE4 0.68x cold-attenuated 3.74 Nm)
    expect(baselineReport.bandEditedPeakNm[0]).toBeGreaterThanOrEqual(5.4);
    const parsedGainInflated = parse7102(rsResult);
    parsedGainInflated.modeGains.curve14[2] = 148;
    const inflatedReport = evaluateDetailedSafety(parsedGainInflated, parsedBase, 2);
    // Firmware sub_3EDCC scales X input (not Y output), so peak remains bounded by table max (5.50 Nm),
    // while non-unity modeGain removes factory RS5 exemption and flags severity !== 'ok'
    expect(inflatedReport.bandEditedPeakNm[2]).toBeLessThanOrEqual(5.5);
    expect(inflatedReport.overall.severity).not.toBe('ok');

    // Non-monotonic curve14 row triggers sub_40516 -> DTC 0x3998 danger violation
    const nonMono = parse7102(asStock);
    nonMono.curve14[2].y[5] = nonMono.curve14[2].y[4] - 50;
    const monoReport = evaluateDetailedSafety(nonMono, parsedBase, 2);
    expect(monoReport.overall.severity).toBe('danger');
    expect(monoReport.violations.some((v) => v.code === 'c14_non_monotonic')).toBe(true);
  });
});
