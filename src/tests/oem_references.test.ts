import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  getOemReference7102,
  getOemReferenceParsed,
  readChassisSnapshot,
  sampleLayerAtSpeedAndInputs,
} from '../core/oemReferences';

const dsDir = join(process.cwd(), 'datasets/decoded_bins/X0411');

describe('OEM References & Fixed-Coordinate Sampler', () => {
  it('reconstructs A5 0853, RS4 0851, RS5 0848, and RS5 MY24 0888 byte-for-byte', () => {
    const pairs = [
      ['a5_0853', 'B9_A5_8W2_0853_7102_TOEM.bin'],
      ['rs4_0851', 'B9_RS4_8W0_0851_7102_TOEM.bin'],
      ['rs5_0848', 'B9_RS5_8W2_0848_7102_TOEM.bin'],
      ['rs5_0888', 'B9_RS5_MY24_8W2_0888_7102_TOEM.bin'],
    ] as const;

    for (const [id, file] of pairs) {
      const refBytes = getOemReference7102(id);
      expect(refBytes.length).toBe(8192);
      const fp = join(dsDir, file);
      if (existsSync(fp)) {
        expect(refBytes).toEqual(new Uint8Array(readFileSync(fp)));
      }
    }
  });

  it('produces zero delta when comparing A5 0853 against itself and preserves RS5 curve10 high-input falloff at 102 km/h', () => {
    const a5 = getOemReferenceParsed('a5_0853');
    const rs4 = getOemReferenceParsed('rs4_0851');
    const rs5_0848 = getOemReferenceParsed('rs5_0848');
    const rs5_0888 = getOemReferenceParsed('rs5_0888');

    const c10Inputs = [0, 150, 450, 900, 1500, 2400, 3600, 4800, 6000];
    const sA5 = sampleLayerAtSpeedAndInputs(a5, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    const sA5Dup = sampleLayerAtSpeedAndInputs(a5, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    expect(sA5.values).toEqual(sA5Dup.values);

    const sRs4 = sampleLayerAtSpeedAndInputs(rs4, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    const sRs5Old = sampleLayerAtSpeedAndInputs(rs5_0848, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    const sRs5My24 = sampleLayerAtSpeedAndInputs(rs5_0888, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });

    // Index 3 = X=900, Index 8 = X=6000
    expect(sA5.values[8]).toBeGreaterThan(sA5.values[3]);
    expect(sRs4.values[8]).toBeGreaterThan(sRs4.values[3]);
    expect(sRs5Old.values[8]).toBeLessThan(sRs5Old.values[3]);
    expect(sRs5My24.values[8]).toBeLessThan(sRs5My24.values[3]);
  });

  it('samples MY24 0888 up to 300 km/h and reads shared-speed T3 damping accurately', () => {
    const a5 = getOemReferenceParsed('a5_0853');
    const rs5 = getOemReferenceParsed('rs5_0848');
    const my24 = getOemReferenceParsed('rs5_0888');

    const res300 = sampleLayerAtSpeedAndInputs(my24, 'curve14', 2, 300, [1024, 2048], {
      applyModeGain: true,
    });
    expect(res300.maxStoredSpeedKmh).toBe(300);
    expect(res300.outOfDomain).toEqual([false, false]);

    // Warm operating temp (>=23°C): 0x0DD8=0 and 0x0DB4=1024 -> full 5632 Q10 (5.50 Nm) standstill assist
    const warmPark = sampleLayerAtSpeedAndInputs(a5, 'curve14', 2, 0, [4096], {
      applyModeGain: true,
    });
    expect(warmPark.values[0]).toBe(5632);

    // Cold grease opt-in (<20°C sub_3F2D0 0x0DE4 @ 0 km/h = ~0.68x attenuation before cold boost 0x0DB4)
    const coldParkScalar = sampleLayerAtSpeedAndInputs(a5, 'curve14', 2, 0, [4096], {
      applyModeGain: true,
      applySpeedScalar: true,
    });
    expect(coldParkScalar.values[0]).toBeLessThan(4000);

    const cA5 = readChassisSnapshot(a5, 2);
    const cRs5 = readChassisSnapshot(rs5, 2);
    expect(cA5.t3At140Kmh).toBe(277);
    expect(cRs5.t3At140Kmh).toBe(340);
  });

  it('models firmware sub_3EDCC X-axis modeGain scaling on curve14 (plateau stays 5632, mid-ramp shifts ~-11% on RS4)', () => {
    const a5 = getOemReferenceParsed('a5_0853');
    const rs4 = getOemReferenceParsed('rs4_0851');

    // RS4 0851 has modeGains.curve14 = [121, 121, 121]; scaling X input preserves 0 km/h plateau at high lock
    const rs4AtFullLock = sampleLayerAtSpeedAndInputs(rs4, 'curve14', 2, 0, [4096], {
      applyModeGain: true,
    });
    expect(rs4AtFullLock.values[0]).toBe(5632);

    const a5Mid = sampleLayerAtSpeedAndInputs(a5, 'curve14', 2, 0, [1536], {
      applyModeGain: true,
    });
    const rs4Mid = sampleLayerAtSpeedAndInputs(rs4, 'curve14', 2, 0, [1536], {
      applyModeGain: true,
    });
    expect(rs4Mid.values[0]).toBeLessThan(Math.round(a5Mid.values[0] * 0.92));
  });
});
