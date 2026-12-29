import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse7102, writeModeGain } from '../core/mapCodec';
import {
  getOemReference7102,
  getOemReferenceParsed,
  readChassisSnapshot,
  sampleLayerAtSpeedAndInputs,
} from '../core/oemReferences';

const dsDir = join(process.cwd(), 'datasets/decoded_bins/X0411');

describe('OEM References & Fixed-Coordinate Sampler', () => {
  it('reconstructs A5 0853 and RS5 0848 byte-for-byte', () => {
    const pairs = [
      ['a5_0853', 'B9_A5_8W2_0853_7102_TOEM.bin'],
      ['rs5_0848', 'B9_RS5_8W2_0848_7102_TOEM.bin'],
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
    const rs5 = getOemReferenceParsed('rs5_0848');

    const c10Inputs = [0, 150, 450, 900, 1500, 2400, 3600, 4800, 6000];
    const sA5 = sampleLayerAtSpeedAndInputs(a5, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    const sA5Dup = sampleLayerAtSpeedAndInputs(a5, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });
    expect(sA5.values).toEqual(sA5Dup.values);

    const sRs5 = sampleLayerAtSpeedAndInputs(rs5, 'curve10', 2, 102, c10Inputs, { applyModeGain: true });

    // Index 3 = X=900, Index 8 = X=6000
    expect(sA5.values[8]).toBeGreaterThan(sA5.values[3]);
    expect(sRs5.values[8]).toBeLessThan(sRs5.values[3]);
  });

  it('samples warm/cold park assist and reads shared-speed T3 damping accurately', () => {
    const a5 = getOemReferenceParsed('a5_0853');
    const rs5 = getOemReferenceParsed('rs5_0848');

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

  it('models firmware sub_3EDCC X-axis modeGain scaling on curve14 (plateau stays 5632, mid-ramp shifts lower)', () => {
    const a5 = getOemReferenceParsed('a5_0853');
    const scaled = parse7102(writeModeGain(a5.bytes, 'curve14', 2, 121));

    // Lowering curve14 modeGain to 121/128 scales X input: plateau at high lock stays 5632, mid-ramp drops
    const atFullLock = sampleLayerAtSpeedAndInputs(scaled, 'curve14', 2, 0, [4096], {
      applyModeGain: true,
    });
    expect(atFullLock.values[0]).toBe(5632);

    const a5Mid = sampleLayerAtSpeedAndInputs(a5, 'curve14', 2, 0, [1536], {
      applyModeGain: true,
    });
    const scaledMid = sampleLayerAtSpeedAndInputs(scaled, 'curve14', 2, 0, [1536], {
      applyModeGain: true,
    });
    expect(scaledMid.values[0]).toBeLessThan(Math.round(a5Mid.values[0] * 0.92));
  });
});
