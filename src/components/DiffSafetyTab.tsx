import React from 'react';
import { ShieldAlert, ShieldCheck, AlertTriangle } from 'lucide-react';
import { SAFE_LIMITS, type DetailedSafetyReport } from '../core/safetyLimits';
import type { BlockDiffSummary, Parsed7102 } from '../core/types';

interface DiffSafetyTabProps {
  parsedCurrent: Parsed7102;
  parsedStock: Parsed7102;
  safetyReport: DetailedSafetyReport;
  diff: BlockDiffSummary;
}

export const DiffSafetyTab: React.FC<DiffSafetyTabProps> = ({
  parsedCurrent,
  safetyReport,
  diff,
}) => {
  const { violations, bandCeilingsNm, bandEditedPeakNm, envelope } = safetyReport;

  const limitRows = [
    {
      name: 'Main Steering Weight (curve14)',
      oem: `Up to ${SAFE_LIMITS.curve14.oemMaxQ10} Q10 (5.80 Nm)`,
      safe: `Up to ${SAFE_LIMITS.curve14.recommendedMaxPeakQ10} Q10 (6.05 Nm)`,
      hard: `${SAFE_LIMITS.curve14.hardClampQ10} Q10 (7.00 Nm, clamp 0x00D6)`,
      rule: `Point X0 must stay 0; Park ${SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[0]}..+${SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[1]}%, Hwy ${SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[0]}..+${SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[1]}%`,
    },
    {
      name: 'Active Return Rate (curve10)',
      oem: 'Up to 5600 Q10',
      safe: `60%..135% (up to ${SAFE_LIMITS.curve10.recommendedMaxQ10} Q10)`,
      hard: `${SAFE_LIMITS.curve10.hardMaxQ10} Q10 (8.00 Nm); 0 km/h row = 0`,
      rule: '0 km/h row must remain 0 to prevent stationary shudder',
    },
    {
      name: 'Drive Select Multipliers (0x02CB..0x02D0)',
      oem: `${SAFE_LIMITS.modeGain.oemRange[0]}..${SAFE_LIMITS.modeGain.oemRange[1]} (0.94×..1.04×)`,
      safe: `${SAFE_LIMITS.modeGain.recommendedRange[0]}..${SAFE_LIMITS.modeGain.recommendedRange[1]} (±15%)`,
      hard: `${SAFE_LIMITS.modeGain.hardRange[0]}..${SAFE_LIMITS.modeGain.hardRange[1]}`,
      rule: 'Large Mode Gain offsets diverge from ASIL-D float model',
    },
    {
      name: 'Bump Isolation Filter (LPF + ASIL Mirror)',
      oem: `${SAFE_LIMITS.lpfMovingQ8.oemDefault} (α=0.50); standstill ${SAFE_LIMITS.lpfMovingQ8.unityStandstill}`,
      safe: `${SAFE_LIMITS.lpfMovingQ8.recommendedRange[0]}..${SAFE_LIMITS.lpfMovingQ8.recommendedRange[1]} (α 0.28..0.88)`,
      hard: `${SAFE_LIMITS.lpfMovingQ8.hardRange[0]}..${SAFE_LIMITS.lpfMovingQ8.hardRange[1]} + f32 sync`,
      rule: '0x0090..0x009F float32 mirror must always match 0x0262..0x0269',
    },
    {
      name: 'Speed & Quick-Input Dampers (T3 / T4)',
      oem: `T3 mid ${SAFE_LIMITS.dampingT3MidQ10.oemRange[0]}..${SAFE_LIMITS.dampingT3MidQ10.oemRange[1]}; T4 max ${SAFE_LIMITS.dampingT4MaxQ10.oemRange[0]}..${SAFE_LIMITS.dampingT4MaxQ10.oemRange[1]}`,
      safe: `T3 ${SAFE_LIMITS.dampingT3MidQ10.recommendedRange[0]}..${SAFE_LIMITS.dampingT3MidQ10.recommendedRange[1]}; T4 ${SAFE_LIMITS.dampingT4MaxQ10.recommendedRange[0]}..${SAFE_LIMITS.dampingT4MaxQ10.recommendedRange[1]}`,
      hard: '0..1024 (torque clamp 0x00CC = 0.50 Nm)',
      rule: 'Summed directly in ASIL-D monitor — zero model mismatch risk',
    },
    {
      name: 'Drive Select Active Return (Strength & Speed)',
      oem: `Strength ${SAFE_LIMITS.modeReturnStrength.oemRange[0]}..${SAFE_LIMITS.modeReturnStrength.oemRange[1]} · Speed ${SAFE_LIMITS.modeReturnAttack.oemRange[0]}..${SAFE_LIMITS.modeReturnAttack.oemRange[1]}`,
      safe: `Strength ${SAFE_LIMITS.modeReturnStrength.safeRange[0]}..${SAFE_LIMITS.modeReturnStrength.safeRange[1]} · Speed ${SAFE_LIMITS.modeReturnAttack.safeRange[0]}..${SAFE_LIMITS.modeReturnAttack.safeRange[1]}`,
      hard: `Strength 20..120 · Speed 40..600 · R2 floor ≥ ${SAFE_LIMITS.returnR2SpeedQ10.safeMinFloorQ10} Q10`,
      rule: 'Values below Strength 20 lose reliable highway self-centering',
    },
  ];

  return (
    <div className="space-y-4">
      {/* Violations Summary */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
        <div className="mb-2 flex items-center justify-between text-xs font-semibold text-zinc-200">
          <span>ASIL-D Safety Diagnostics (sub_489C8)</span>
          <span className="font-mono text-[11px] text-zinc-400">
            0x03CC Envelope: [{envelope.maxMotorNm.map((v) => v.toFixed(2)).join(' → ')}] Nm
          </span>
        </div>

        {violations.length === 0 && safetyReport.overall.severity === 'ok' ? (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />
            <span>
              All safety checks passed: zero-points are clean, ASIL LPF floats are synchronized, and
              every speed band stays inside safe headroom.
            </span>
          </div>
        ) : violations.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2.5 text-xs text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" />
            <span>{safetyReport.overall.message}</span>
          </div>
        ) : (
          <div className="space-y-2">
            {violations.map((v) => (
              <div
                key={v.code}
                className={`flex items-start gap-2 rounded-lg border p-2.5 text-xs ${
                  v.severity === 'danger'
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
                }`}
              >
                <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                <div>
                  <div className="font-semibold">{v.title}</div>
                  <div className="text-[11px] opacity-90">{v.details}</div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Per-Speed ASIL Headroom Table */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
        <div className="mb-2 text-xs font-semibold text-zinc-200">
          Speed-Band Headroom vs ASIL-D{' '}
          <span className="font-mono text-amber-300">7102[0x03CC]</span>{' '}
          <span className="font-normal text-zinc-500">(warm ≥23 °C · X-scaled 8.0 Nm peak vs stock envelope)</span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-zinc-800 text-zinc-500">
                <th className="px-2 py-1.5 text-left">Band</th>
                <th className="px-2 py-1.5 text-right">Speed</th>
                <th className="px-2 py-1.5 text-right">Effective Peak</th>
                <th className="px-2 py-1.5 text-right">0x03CC Limit</th>
                <th className="px-2 py-1.5 text-right">Headroom</th>
              </tr>
            </thead>
            <tbody>
              {parsedCurrent.curve14SpeedsKmh.map((spd, b) => {
                const peak = bandEditedPeakNm[b] ?? 0;
                const ceil = bandCeilingsNm[b] ?? 7.5;
                const headroom = ceil - peak;
                const tight = headroom < 0.25;
                return (
                  <tr key={b} className="border-b border-zinc-800/50">
                    <td className="px-2 py-1 text-zinc-400">Band {b}</td>
                    <td className="px-2 py-1 text-right text-zinc-200">{spd} km/h</td>
                    <td className="px-2 py-1 text-right text-amber-300">{peak.toFixed(2)} Nm</td>
                    <td className="px-2 py-1 text-right text-zinc-400">{ceil.toFixed(2)} Nm</td>
                    <td
                      className={`px-2 py-1 text-right font-semibold ${
                        headroom < 0
                          ? 'text-rose-400'
                          : tight
                            ? 'text-amber-300'
                            : 'text-emerald-400'
                      }`}
                    >
                      {headroom >= 0 ? `+${headroom.toFixed(2)}` : headroom.toFixed(2)} Nm
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Verified Limits Reference Table */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
        <div className="mb-2 text-xs font-semibold text-zinc-200">
          Verified Safe Corridors for <span className="font-mono text-amber-300">7102</span> (J0411 Disassembly)
        </div>
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-[11px]">
            <thead>
              <tr className="border-b border-zinc-800 text-zinc-500">
                <th className="px-2 py-1.5 text-left">Parameter</th>
                <th className="px-2 py-1.5 text-left">OEM Range</th>
                <th className="px-2 py-1.5 text-left text-emerald-400">Recommended</th>
                <th className="px-2 py-1.5 text-left text-amber-400">Hard Clamp</th>
                <th className="px-2 py-1.5 text-left">Engineering Notes</th>
              </tr>
            </thead>
            <tbody>
              {limitRows.map((r) => (
                <tr key={r.name} className="border-b border-zinc-800/50 align-top">
                  <td className="px-2 py-1.5 font-medium text-zinc-200">{r.name}</td>
                  <td className="px-2 py-1.5 font-mono text-zinc-400">{r.oem}</td>
                  <td className="px-2 py-1.5 font-mono text-emerald-300">{r.safe}</td>
                  <td className="px-2 py-1.5 font-mono text-amber-300">{r.hard}</td>
                  <td className="px-2 py-1.5 text-zinc-400">{r.rule}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {diff.otherOffsets.length > 0 && (
          <div className="mt-2.5 flex items-center gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            <span>
              Offsets outside standard maps/chassis ({diff.otherOffsets.length} B):{' '}
              <span className="font-mono">
                {diff.otherOffsets
                  .slice(0, 16)
                  .map((o) => `0x${o.toString(16).padStart(4, '0')}`)
                  .join(', ')}
                {diff.otherOffsets.length > 16 ? '…' : ''}
              </span>
            </span>
          </div>
        )}
      </div>
    </div>
  );
};
