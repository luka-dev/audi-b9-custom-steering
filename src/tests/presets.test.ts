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

  it('builds procedural Audi RS4/RS5 spec over 0853 boilerplate with ok / zero violations and preserves column shape on Park nudge', () => {
    const rsResult = applyPresetRecipe(asStock, asStock, 'rs_stock', 2, 'all_modes', {
      asStock7102: asStock,
    });
    expect(verifyTrailerCrc32(rsResult).valid).toBe(true);
    const parsedRs = parse7102(rsResult);
    expect(parsedRs.modeGains.curve10).toEqual([128, 128, 128]);
    expect(parsedRs.modeGains.curve14).toEqual([128, 128, 128]);
    for (const mode of [0, 1, 2] as DriveSelectMode[]) {
      const report = evaluateDetailedSafety(parsedRs, parsedBase, mode);
      expect(report.violations, `rs_stock m${mode}`).toEqual([]);
      expect(report.overall.severity, `rs_stock m${mode}`).toBe('ok');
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
  });
});
