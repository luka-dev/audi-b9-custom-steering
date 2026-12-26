import React, { useMemo, useState } from 'react';
import {
  getOemReferenceParsed,
  OEM_REFERENCE_LIST,
  sampleLayerAtSpeedAndInputs,
  type OemReferenceId,
} from '../core/oemReferences';
import type { CurveLayerId, DriveSelectMode, Parsed7102 } from '../core/types';

const SHARED_C14_INPUTS = [0, 512, 1024, 1536, 2048, 3072, 4096, 5632, 7168, 8192];
const SHARED_C10_INPUTS = [0, 150, 450, 900, 1500, 2400, 3600, 4800, 6000];
const SHARED_C14_SPEEDS = [0, 6, 21, 40, 70, 102, 135, 200, 250];
const SHARED_C10_SPEEDS = [6, 21, 40, 70, 102, 148, 220];

interface FixedCompareMatrixProps {
  layerId: CurveLayerId;
  activeMode: DriveSelectMode;
  parsedCurrent: Parsed7102;
  compareRefId: OemReferenceId;
  selectedBand: number;
  showDelta: boolean;
  onSelectBand: (band: number) => void;
}

export const FixedCompareMatrix: React.FC<FixedCompareMatrixProps> = ({
  layerId,
  activeMode,
  parsedCurrent,
  compareRefId,
  selectedBand,
  showDelta,
  onSelectBand,
}) => {
  const [applyScaling, setApplyScaling] = useState<boolean>(true);
  const [include300Kmh, setInclude300Kmh] = useState<boolean>(false);

  const refParsed = useMemo(() => getOemReferenceParsed(compareRefId), [compareRefId]);
  const refMeta = useMemo(
    () => OEM_REFERENCE_LIST.find((r) => r.id === compareRefId) ?? OEM_REFERENCE_LIST[0],
    [compareRefId],
  );

  const xInputs = layerId === 'curve14' ? SHARED_C14_INPUTS : SHARED_C10_INPUTS;
  const speeds = useMemo(() => {
    if (layerId === 'curve10') return SHARED_C10_SPEEDS;
    if (compareRefId === 'rs5_0888' && include300Kmh) {
      return [...SHARED_C14_SPEEDS, 300];
    }
    return SHARED_C14_SPEEDS;
  }, [layerId, compareRefId, include300Kmh]);

  const sampledRows = useMemo(() => {
    return speeds.map((spd) => {
      const cur = sampleLayerAtSpeedAndInputs(parsedCurrent, layerId, activeMode, spd, xInputs, {
        applyModeGain: applyScaling,
        applySpeedScalar: applyScaling,
      });
      const ref = sampleLayerAtSpeedAndInputs(refParsed, layerId, activeMode, spd, xInputs, {
        applyModeGain: applyScaling,
        applySpeedScalar: applyScaling,
      });
      return { speedKmh: spd, cur, ref };
    });
  }, [speeds, parsedCurrent, refParsed, layerId, activeMode, xInputs, applyScaling]);

  const nativeSpeeds =
    layerId === 'curve14' ? parsedCurrent.curve14SpeedsKmh : parsedCurrent.curve10SpeedsKmh;

  const nearestNativeBand = (spd: number): number => {
    let bestBand = 0;
    let bestDist = Infinity;
    for (let i = 0; i < nativeSpeeds.length; i++) {
      const d = Math.abs(nativeSpeeds[i] - spd);
      if (d < bestDist) {
        bestDist = d;
        bestBand = i;
      }
    }
    return bestBand;
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-200">
            Fixed Coordinates (interpolated vs {refMeta.shortLabel})
          </span>
          <span>
            {layerId === 'curve14'
              ? 'Values: Q10 Motor Output (1024 = 1.00 Nm)'
              : 'Values: Q10 Active Return Rate (sub_3E428)'}
          </span>
          <span className="text-[10px] text-zinc-500">
            Italic = interpolated · Amber/Green = Current − {refMeta.shortLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-300">
            <input
              type="checkbox"
              checked={applyScaling}
              onChange={(e) => setApplyScaling(e.target.checked)}
              className="accent-amber-400"
            />
            {layerId === 'curve14' ? 'Include Gain × SpeedScalar' : 'Include Mode Gain'}
          </label>
          {layerId === 'curve14' && compareRefId === 'rs5_0888' && (
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950 px-2 py-0.5 text-zinc-300">
              <input
                type="checkbox"
                checked={include300Kmh}
                onChange={(e) => setInclude300Kmh(e.target.checked)}
                className="accent-sky-400"
              />
              Show 300 km/h (MY24)
            </label>
          )}
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-zinc-800 text-zinc-500">
              <th className="sticky left-0 z-10 bg-zinc-900 px-2 py-1.5 text-left font-medium whitespace-nowrap">
                Speed ↓ \ {layerId === 'curve14' ? 'Driver Nm →' : 'Angle |0.1°| →'}
              </th>
              {xInputs.map((xv) => (
                <th key={xv} className="min-w-[60px] px-1.5 py-1.5 text-right font-normal whitespace-nowrap">
                  {layerId === 'curve14' ? (
                    <div className="text-[10px] font-medium text-amber-300/90">
                      {(xv / 1024).toFixed(2)} Nm
                    </div>
                  ) : null}
                  <div className="text-[10px] text-zinc-400">{xv}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sampledRows.map((row) => {
              const nearSelected = nearestNativeBand(row.speedKmh) === selectedBand;
              return (
                <tr
                  key={row.speedKmh}
                  onClick={() => onSelectBand(nearestNativeBand(row.speedKmh))}
                  className={`cursor-pointer border-b border-zinc-800/60 transition-colors ${
                    nearSelected ? 'bg-amber-500/10' : 'hover:bg-zinc-800/40'
                  }`}
                >
                  <td className="sticky left-0 z-10 bg-zinc-900 px-2 py-1 text-zinc-300 whitespace-nowrap">
                    {row.speedKmh} km/h
                  </td>
                  {row.cur.values.map((val, cIdx) => {
                    const refVal = row.ref.values[cIdx];
                    const delta = val - refVal;
                    const outDom = row.cur.outOfDomain[cIdx] || row.ref.outOfDomain[cIdx];
                    const isInterp = row.cur.interpolated[cIdx] || row.ref.interpolated[cIdx];
                    const relShift =
                      refVal > 0 ? Math.abs(delta) / refVal : Math.abs(delta) / 1024;
                    const alpha = (0.07 + Math.min(1, relShift / 0.35) * 0.38).toFixed(3);

                    return (
                      <td key={cIdx} className="p-0.5">
                        <div
                          title={`Current: ${val} | ${refMeta.shortLabel}: ${refVal} (Δ ${delta >= 0 ? '+' : ''}${delta})${outDom ? ' [Endpoint-held / Out of domain]' : ''}`}
                          className={`rounded px-1.5 py-1 text-right ${
                            outDom ? 'border border-dashed border-zinc-700/80 opacity-65' : ''
                          } ${isInterp ? 'italic' : ''}`}
                          style={{
                            backgroundColor: outDom
                              ? 'rgba(113, 113, 122, 0.10)'
                              : delta === 0
                                ? 'transparent'
                                : delta > 0
                                  ? `rgba(16, 185, 129, ${alpha})`
                                  : `rgba(245, 158, 11, ${alpha})`,
                          }}
                        >
                          <div
                            className={
                              outDom
                                ? 'text-zinc-400'
                                : delta > 0
                                  ? 'text-emerald-200'
                                  : delta < 0
                                    ? 'text-amber-200'
                                    : 'text-zinc-200'
                            }
                          >
                            {val}
                          </div>
                          {outDom ? (
                            <div className="text-[8px] leading-none text-zinc-500">held</div>
                          ) : (
                            showDelta &&
                            delta !== 0 && (
                              <div
                                className={`text-[9px] leading-none ${
                                  delta > 0 ? 'text-emerald-400' : 'text-amber-400'
                                }`}
                              >
                                {delta > 0 ? `+${delta}` : delta}
                              </div>
                            )
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
