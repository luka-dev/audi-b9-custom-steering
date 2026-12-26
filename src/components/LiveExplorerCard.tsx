import React, { useId, useMemo, useRef, useState } from 'react';
import { Activity, Sparkles } from 'lucide-react';
import {
  getOemReferenceParsed,
  getSamplingXUnion,
  OEM_REFERENCE_LIST,
  readChassisSnapshot,
  sampleLayerAtSpeedAndInputs,
  type OemReferenceId,
} from '../core/oemReferences';
import type { DetailedSafetyReport } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type ChassisFeelState,
  type DriveSelectMode,
  type Parsed7102,
} from '../core/types';
import type { PresetsByMode, SlotPresetTag } from '../App';
import type { UiMode } from './HeaderBar';

const SLOT_SHORT_NAMES: Record<SlotPresetTag, string> = {
  as_4_5_stock: 'A/S Stock',
  rs_stock: 'RS Stock',
  feather_silk: 'Silk',
  alpine_light: 'Alpine',
  gt_comfort: 'GT',
  nordic_grip: 'Nordic',
  porsche_911: '911',
  hydraulic_classic: 'Hydro',
  rolls_royce: 'Rolls',
  rally_quick: 'Rally',
  track_sport: 'Track',
  rs_pp: 'RS++',
  split_ds: 'Rolls↔Trk',
  oem_stock: 'Stock',
  custom: 'Custom',
};

const C14_TORQUE_SAMPLES = [0, 512, 1024, 1536, 2048, 3072, 4096, 5632, 7168, 8192];
const C10_RATE_SAMPLES = [0, 150, 450, 900, 1500, 2400, 3600, 4800, 6000];
const SPEED_ANCHORS = [0, 40, 102, 150];
type ExplorerViewMode = 'fixed' | 'zoom' | 'delta';

const avgPctDelta = (cur: number[], ref: number[]): number => {
  let sum = 0;
  let cnt = 0;
  for (let i = 0; i < cur.length; i++) {
    if (ref[i] >= 30) {
      sum += ((cur[i] - ref[i]) / ref[i]) * 100;
      cnt++;
    }
  }
  return cnt > 0 ? Math.round(sum / cnt) : 0;
};

interface FeelVerdict {
  headline: string;
  chips: { label: string; tone: 'emerald' | 'amber' | 'sky' | 'rose' }[];
  parkDeltaPct: number;
  loadDeltaPct: number;
  sharpnessDeltaPct: number;
}

function buildFeelVerdict(
  parsedCur: Parsed7102,
  parsedRef: Parsed7102,
  mode: DriveSelectMode,
  compareRefId: OemReferenceId,
): FeelVerdict {
  const parkC = sampleLayerAtSpeedAndInputs(parsedCur, 'curve14', mode, 0, [1024, 1536, 2048], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;
  const parkR = sampleLayerAtSpeedAndInputs(parsedRef, 'curve14', mode, 0, [1024, 1536, 2048], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;
  const midC = sampleLayerAtSpeedAndInputs(parsedCur, 'curve14', mode, 70, [1536, 2560, 4096], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;
  const midR = sampleLayerAtSpeedAndInputs(parsedRef, 'curve14', mode, 70, [1536, 2560, 4096], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;
  const hwyC = sampleLayerAtSpeedAndInputs(parsedCur, 'curve14', mode, 150, [1024, 2048, 3072], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;
  const hwyR = sampleLayerAtSpeedAndInputs(parsedRef, 'curve14', mode, 150, [1024, 2048, 3072], {
    applyModeGain: true,
    applySpeedScalar: true,
  }).values;

  const parkDeltaPct = avgPctDelta(parkC, parkR);
  const midDeltaPct = avgPctDelta(midC, midR);
  const hwyDeltaPct = avgPctDelta(hwyC, hwyR);
  const loadDeltaPct = Math.round((midDeltaPct + hwyDeltaPct) / 2);

  const c10C = sampleLayerAtSpeedAndInputs(parsedCur, 'curve10', mode, 102, [150, 900, 2400, 4800], {
    applyModeGain: true,
  }).values;
  const c10R = sampleLayerAtSpeedAndInputs(parsedRef, 'curve10', mode, 102, [150, 900, 2400, 4800], {
    applyModeGain: true,
  }).values;
  const c10DeltaPct = avgPctDelta(c10C, c10R);
  const c10HighDeltaPct = avgPctDelta(c10C.slice(2), c10R.slice(2));

  const chC = readChassisSnapshot(parsedCur, mode);
  const chR = readChassisSnapshot(parsedRef, mode);
  const lpfDeltaPct = Math.round(((chC.lpfMovingAlpha - chR.lpfMovingAlpha) / Math.max(0.1, chR.lpfMovingAlpha)) * 100);
  const attackRatio = chC.returnAttack / Math.max(1, chR.returnAttack);
  const attackDeltaPct = Math.round((attackRatio - 1) * 100);
  const t3DiffPct = Math.round(((chR.t3At140Kmh - chC.t3At140Kmh) / Math.max(1, chR.t3At140Kmh)) * 100);
  const sharpnessDeltaPct = Math.max(-100, Math.min(100, Math.round((lpfDeltaPct + attackDeltaPct * 0.5) / 1.5)));

  const chips: FeelVerdict['chips'] = [];
  if (Math.abs(parkDeltaPct) >= 3) {
    chips.push({
      label: `Park ${parkDeltaPct > 0 ? `+${parkDeltaPct}% lighter` : `${parkDeltaPct}% firmer`}`,
      tone: parkDeltaPct > 0 ? 'emerald' : 'amber',
    });
  }
  if (Math.abs(loadDeltaPct) >= 3) {
    chips.push({
      label: `Corner/Hwy ${loadDeltaPct > 0 ? `+${loadDeltaPct}% lighter` : `${Math.abs(loadDeltaPct)}% heavier`}`,
      tone: loadDeltaPct < 0 ? 'amber' : 'emerald',
    });
  }
  if (Math.abs(attackDeltaPct) >= 15) {
    chips.push({
      label: attackRatio >= 1.15 ? `Snap ${attackRatio.toFixed(1)}× faster` : `Calm return ${attackDeltaPct}%`,
      tone: attackRatio >= 1.15 ? 'rose' : 'sky',
    });
  }
  if (Math.abs(lpfDeltaPct) >= 10) {
    chips.push({
      label: lpfDeltaPct > 0 ? `Tarmac +${lpfDeltaPct}% raw` : `Bumps ${Math.abs(lpfDeltaPct)}% smoother`,
      tone: lpfDeltaPct > 0 ? 'rose' : 'sky',
    });
  } else if (Math.abs(t3DiffPct) >= 12 && chips.length < 3) {
    chips.push({
      label: t3DiffPct > 0 ? `Drag -${t3DiffPct}% freer` : `Fluid +${Math.abs(t3DiffPct)}% damped`,
      tone: t3DiffPct > 0 ? 'rose' : 'sky',
    });
  } else if (Math.abs(c10HighDeltaPct) >= 12 && chips.length < 3) {
    chips.push({
      label: `Ret rate ${c10HighDeltaPct > 0 ? `+${c10HighDeltaPct}%` : `${c10HighDeltaPct}%`} @angle`,
      tone: c10HighDeltaPct < 0 ? 'amber' : 'sky',
    });
  }

  const hasExactMatch =
    chips.length === 0 &&
    Math.abs(parkDeltaPct) < 2 &&
    Math.abs(loadDeltaPct) < 2 &&
    Math.abs(c10DeltaPct) < 3 &&
    Math.abs(chC.t3At140Kmh - chR.t3At140Kmh) <= 1 &&
    chC.returnStrength === chR.returnStrength &&
    chC.returnAttack === chR.returnAttack &&
    Math.abs(chC.lpfMovingAlpha - chR.lpfMovingAlpha) < 0.01;

  let headline: string;
  if (hasExactMatch) {
    headline =
      compareRefId === 'a5_0853'
        ? 'Matches OEM A/S 0853 Stock — pick a preset or drag sliders to feel the shift.'
        : 'Matches OEM RS5 0848 character in this Drive Select slot.';
  } else if (chips.length === 0) {
    headline =
      'Subtle Tune Adjustment — matches reference assist weight with refined velocity-loop or chassis damping.';
  } else if (loadDeltaPct <= -28) {
    headline = 'Heavy Mechanical Load & Direct Bite — builds serious front-end confidence under speed.';
  } else if (parkDeltaPct >= 8 && loadDeltaPct <= -8) {
    headline = 'Luxury Contrast — 1-finger easy parking that locks down firm & composed at highway speed.';
  } else if (loadDeltaPct <= -6 && attackRatio >= 1.25) {
    headline = 'RS Dynamic Character — planted mid-corner weight with rapid snap-back out of apexes.';
  } else if (lpfDeltaPct <= -15 || attackDeltaPct <= -20) {
    headline = 'Grand Tourer Silk — filters harsh road buzz and calms steering return.';
  } else if (parkDeltaPct > 3 || loadDeltaPct > 3) {
    headline = 'Effortless & Agile — lighter assist across town with lively steering response.';
  } else {
    headline = 'Custom Balanced Tune — sculpted weight, road texture & return response.';
  }

  return { headline, chips: chips.slice(0, 3), parkDeltaPct, loadDeltaPct, sharpnessDeltaPct };
}

interface MiniChartProps {
  title: string;
  subtitle: string;
  badge?: string;
  xInputs: number[];
  curValues: number[];
  refValues: number[];
  curOutOfDomain: boolean[];
  refOutOfDomain: boolean[];
  fanSeries: number[][];
  viewMode: ExplorerViewMode;
  unitMode: 'nm' | 'q10';
}

interface PlotPt {
  sx: number;
  sy: number;
  diff: number;
  pct: number | null;
  cur: number;
  ref: number;
  x: number;
  outCur: boolean;
  outRef: boolean;
}

const MiniDualCurvePlot: React.FC<MiniChartProps> = ({
  title,
  subtitle,
  badge,
  xInputs,
  curValues,
  refValues,
  curOutOfDomain,
  refOutOfDomain,
  fanSeries,
  viewMode,
  unitMode,
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const rawUid = useId();
  const uid = rawUid.replace(/[^a-zA-Z0-9_-]/g, '');
  const gradId = `delta-grad-${uid}`;
  const clipId = `plot-clip-${uid}`;

  const w = 290;
  const h = 78;
  const padL = 6;
  const padR = 6;
  const padT = 8;
  const padB = 10;
  const pw = w - padL - padR;
  const ph = h - padT - padB;
  const maxX = xInputs[xInputs.length - 1] || 1;
  const deltaMode = viewMode === 'delta';

  const { curPts, refPts, fanPaths, zeroY, deltaSegments, peakLabel, scaleTag, exceededFixed } = useMemo(() => {
    const toSx = (x: number) => padL + (x / maxX) * pw;
    if (deltaMode) {
      const pcts: (number | null)[] = curValues.map((v, i) => {
        const rv = refValues[i];
        if (curOutOfDomain[i] || refOutOfDomain[i] || rv < 25) return null;
        return ((v - rv) / rv) * 100;
      });
      const validPcts = pcts.filter((p): p is number => p !== null);
      const maxAbs = Math.max(10, ...validPcts.map((p) => Math.abs(p))) * 1.15;
      const midY = padT + ph / 2;
      const pts: PlotPt[] = xInputs.map((xv, i) => ({
        sx: toSx(xv),
        sy: pcts[i] !== null ? midY - (pcts[i]! / maxAbs) * (ph / 2) : midY,
        diff: curValues[i] - refValues[i],
        pct: pcts[i],
        cur: curValues[i],
        ref: refValues[i],
        x: xv,
        outCur: Boolean(curOutOfDomain[i]),
        outRef: Boolean(refOutOfDomain[i]),
      }));
      const segs: PlotPt[][] = [];
      let curSeg: PlotPt[] = [];
      for (const pt of pts) {
        if (pt.pct !== null) {
          curSeg.push(pt);
        } else {
          if (curSeg.length > 0) {
            segs.push(curSeg);
            curSeg = [];
          }
        }
      }
      if (curSeg.length > 0) segs.push(curSeg);

      const maxPct = validPcts.reduce((best, p) => (Math.abs(p) > Math.abs(best) ? p : best), 0);
      const roundedMax = Math.round(maxPct);
      const peakStr = validPcts.length > 0 ? `${roundedMax > 0 ? '+' : ''}${roundedMax}%` : 'n/a';
      const sTag = `±${Math.round(maxAbs)}%`;
      return {
        curPts: pts,
        refPts: pts,
        fanPaths: [] as string[],
        zeroY: midY,
        deltaSegments: segs,
        peakLabel: peakStr,
        scaleTag: sTag,
        exceededFixed: false,
      };
    }

    const fixedMax = unitMode === 'nm' ? 6144 : 5800;
    const peakBoth = Math.max(0, ...curValues, ...refValues);
    const maxY =
      viewMode === 'zoom'
        ? Math.max(200, peakBoth) * 1.08
        : fixedMax;
    const isExceeded = viewMode === 'fixed' && peakBoth > fixedMax;
    const mapY = (v: number) => padT + ph - Math.max(0, Math.min(1, v / maxY)) * ph;

    const cPts: PlotPt[] = xInputs.map((xv, i) => ({
      sx: toSx(xv),
      sy: mapY(curValues[i]),
      diff: curValues[i] - refValues[i],
      pct:
        !curOutOfDomain[i] && !refOutOfDomain[i] && refValues[i] >= 25
          ? ((curValues[i] - refValues[i]) / refValues[i]) * 100
          : null,
      cur: curValues[i],
      ref: refValues[i],
      x: xv,
      outCur: Boolean(curOutOfDomain[i]),
      outRef: Boolean(refOutOfDomain[i]),
    }));
    const rPts: PlotPt[] = xInputs.map((xv, i) => ({
      sx: toSx(xv),
      sy: mapY(refValues[i]),
      diff: 0,
      pct: 0,
      cur: refValues[i],
      ref: refValues[i],
      x: xv,
      outCur: Boolean(refOutOfDomain[i]),
      outRef: Boolean(refOutOfDomain[i]),
    }));
    const fPaths = fanSeries.map((row) =>
      xInputs
        .map((xv, i) => `${i === 0 ? 'M' : 'L'} ${toSx(xv).toFixed(1)} ${mapY(row[i]).toFixed(1)}`)
        .join(' '),
    );
    const peakV = Math.max(...curValues);
    const peakStr = unitMode === 'nm' ? `${(peakV / 1024).toFixed(2)} Nm` : `${peakV} Q10`;
    const yCeilingLabel =
      unitMode === 'nm' ? `${(maxY / 1024).toFixed(1)} Nm` : `${Math.round(maxY)} Q10`;
    return {
      curPts: cPts,
      refPts: rPts,
      fanPaths: fPaths,
      zeroY: padT + ph,
      deltaSegments: [] as PlotPt[][],
      peakLabel: peakStr,
      scaleTag: isExceeded ? `cap ${yCeilingLabel} (>limit)` : `Y≤${yCeilingLabel}`,
      exceededFixed: isExceeded,
    };
  }, [xInputs, curValues, refValues, curOutOfDomain, refOutOfDomain, fanSeries, deltaMode, viewMode, unitMode, maxX, pw, ph]);

  const pathOf = (pts: { sx: number; sy: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`).join(' ');

  const hovered = hoverIdx !== null && hoverIdx < curPts.length ? curPts[hoverIdx] : null;
  const formatVal = (v: number) =>
    unitMode === 'nm' ? `${(v / 1024).toFixed(2)}Nm` : `${v}`;

  const handleMouseMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg || curPts.length === 0) return;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0) return;
    const svgX = ((e.clientX - rect.left) / rect.width) * w;
    let bestIdx = 0;
    let bestDist = Infinity;
    for (let i = 0; i < curPts.length; i++) {
      const dist = Math.abs(curPts[i].sx - svgX);
      if (dist < bestDist) {
        bestDist = dist;
        bestIdx = i;
      }
    }
    setHoverIdx(bestIdx);
  };

  const renderHoverReadout = () => {
    if (!hovered) return peakLabel;
    const pctStr =
      hovered.pct !== null
        ? ` (${Math.round(hovered.pct) > 0 ? '+' : ''}${Math.round(hovered.pct)}%)`
        : hovered.outCur || hovered.outRef
          ? ' (held)'
          : '';
    return `${formatVal(hovered.cur)}${pctStr}`;
  };

  return (
    <div className="rounded-lg border border-zinc-800/80 bg-zinc-950/75 px-2 py-1.5">
      <div className="mb-0.5 flex items-center justify-between text-[10px]">
        <div className="flex items-center gap-1.5">
          <span className="font-semibold text-zinc-200">{title}</span>
          <span className="text-[9px] text-zinc-500">{subtitle}</span>
        </div>
        <div className="flex items-center gap-1">
          {badge && (
            <span className="rounded bg-amber-500/15 px-1 font-mono text-[9px] text-amber-300">
              {badge}
            </span>
          )}
          <span className="font-mono text-[9px] text-zinc-400">
            {renderHoverReadout()}
          </span>
        </div>
      </div>

      <svg
        ref={svgRef}
        viewBox={`0 0 ${w} ${h}`}
        className="h-[70px] w-full cursor-crosshair select-none"
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={padL - 2} y={padT - 2} width={pw + 4} height={ph + 4} />
          </clipPath>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse">
            <stop offset={`${(zeroY / h) * 100}%`} stopColor="#34d399" />
            <stop offset={`${(zeroY / h) * 100}%`} stopColor="#f59e0b" />
          </linearGradient>
          <linearGradient id={`${gradId}-fill`} x1="0" y1="0" x2="0" y2={h} gradientUnits="userSpaceOnUse">
            <stop offset={`${(zeroY / h) * 100}%`} stopColor="rgba(16,185,129,0.22)" />
            <stop offset={`${(zeroY / h) * 100}%`} stopColor="rgba(245,158,11,0.22)" />
          </linearGradient>
        </defs>

        <line x1={padL} y1={zeroY} x2={w - padR} y2={zeroY} stroke="#27272a" strokeWidth={1} strokeDasharray={deltaMode ? '3 2' : undefined} />
        <text x={padL + 1} y={padT + 6} className={`font-mono text-[7px] ${exceededFixed ? 'fill-amber-400' : 'fill-zinc-500'}`}>
          {scaleTag}
        </text>

        {!deltaMode && (
          <g clipPath={`url(#${clipId})`}>
            {fanPaths.map((d, idx) => (
              <path key={idx} d={d} fill="none" stroke="#52525b" strokeOpacity={0.22} strokeWidth={0.9} />
            ))}
            {curPts.slice(1).map((p1, i) => {
              const p0 = curPts[i];
              const r0 = refPts[i];
              const r1 = refPts[i + 1];
              const heldSeg = p0.outCur || p0.outRef || p1.outCur || p1.outRef;
              const fillAlpha = heldSeg ? 0.06 : 0.17;
              const d0 = p0.diff;
              const d1 = p1.diff;
              if (d0 * d1 < 0) {
                const denom = Math.abs(d0) + Math.abs(d1);
                const t = denom > 0 ? Math.abs(d0) / denom : 0.5;
                const cx = p0.sx + t * (p1.sx - p0.sx);
                const cy = p0.sy + t * (p1.sy - p0.sy);
                return (
                  <g key={`seg-${i}`}>
                    {Math.abs(d0) >= 4 && (
                      <polygon
                        points={`${p0.sx.toFixed(1)},${p0.sy.toFixed(1)} ${cx.toFixed(1)},${cy.toFixed(1)} ${r0.sx.toFixed(1)},${r0.sy.toFixed(1)}`}
                        fill={d0 > 0 ? `rgba(16, 185, 129, ${fillAlpha})` : `rgba(245, 158, 11, ${fillAlpha})`}
                      />
                    )}
                    {Math.abs(d1) >= 4 && (
                      <polygon
                        points={`${cx.toFixed(1)},${cy.toFixed(1)} ${p1.sx.toFixed(1)},${p1.sy.toFixed(1)} ${r1.sx.toFixed(1)},${r1.sy.toFixed(1)}`}
                        fill={d1 > 0 ? `rgba(16, 185, 129, ${fillAlpha})` : `rgba(245, 158, 11, ${fillAlpha})`}
                      />
                    )}
                  </g>
                );
              }
              const netDiff = (d0 + d1) / 2;
              if (Math.abs(netDiff) < 4) return null;
              const poly = `${p0.sx.toFixed(1)},${p0.sy.toFixed(1)} ${p1.sx.toFixed(1)},${p1.sy.toFixed(1)} ${r1.sx.toFixed(1)},${r1.sy.toFixed(1)} ${r0.sx.toFixed(1)},${r0.sy.toFixed(1)}`;
              return (
                <polygon
                  key={`seg-${i}`}
                  points={poly}
                  fill={netDiff > 0 ? `rgba(16, 185, 129, ${fillAlpha})` : `rgba(245, 158, 11, ${fillAlpha})`}
                />
              );
            })}
            <path
              d={pathOf(refPts)}
              fill="none"
              stroke="#38bdf8"
              strokeOpacity={0.9}
              strokeWidth={1.6}
              strokeDasharray="3 3"
            />
            <path d={pathOf(curPts)} fill="none" stroke="#fbbf24" strokeWidth={2} />
          </g>
        )}

        {deltaMode &&
          deltaSegments.map((seg, segIdx) => (
            <g key={`dseg-${segIdx}`}>
              {seg.length > 1 && (
                <>
                  <path
                    d={`${pathOf(seg)} L ${seg[seg.length - 1].sx.toFixed(1)} ${zeroY.toFixed(1)} L ${seg[0].sx.toFixed(1)} ${zeroY.toFixed(1)} Z`}
                    fill={`url(#${gradId}-fill)`}
                  />
                  <path d={pathOf(seg)} fill="none" stroke={`url(#${gradId})`} strokeWidth={2} />
                </>
              )}
            </g>
          ))}

        <g clipPath={`url(#${clipId})`}>
          {curPts.map((pt, i) => {
            if (deltaMode && pt.pct === null) {
              return (
                <circle
                  key={i}
                  cx={pt.sx}
                  cy={zeroY}
                  r={hoverIdx === i ? 3 : 1.5}
                  fill="#52525b"
                  opacity={0.5}
                />
              );
            }
            const isHeld = pt.outCur || pt.outRef;
            return (
              <circle
                key={i}
                cx={pt.sx}
                cy={pt.sy}
                r={hoverIdx === i ? 3.4 : 2}
                opacity={isHeld && hoverIdx !== i ? 0.35 : 1}
                fill={
                  hoverIdx === i
                    ? '#fff'
                    : isHeld
                      ? '#a1a1aa'
                      : pt.diff > 0
                        ? '#34d399'
                        : pt.diff < 0
                          ? '#f59e0b'
                          : '#d4d4d8'
                }
              />
            );
          })}
        </g>
      </svg>
    </div>
  );
};

interface SignedFeelBarProps {
  label: string;
  pct: number;
  maxScale: number;
  negLabel: string;
  posLabel: string;
}

const SignedFeelBar: React.FC<SignedFeelBarProps> = ({
  label,
  pct,
  maxScale,
  negLabel,
  posLabel,
}) => {
  const clamped = Math.max(-maxScale, Math.min(maxScale, pct));
  const widthPct = (Math.abs(clamped) / maxScale) * 50;
  const isNeg = pct < 0;
  const isPos = pct > 0;
  return (
    <div className="text-[9px]">
      <div className="flex items-center justify-between text-zinc-400">
        <span>{label}</span>
        <span
          className={`font-mono font-semibold ${
            isNeg ? 'text-amber-300' : isPos ? 'text-emerald-300' : 'text-zinc-400'
          }`}
        >
          {pct === 0 ? 'Ref (0%)' : `${pct > 0 ? `+${pct}% ${posLabel}` : `${pct}% ${negLabel}`}`}
        </span>
      </div>
      <div className="relative mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
        <div className="absolute top-0 bottom-0 left-1/2 w-px bg-zinc-600" />
        {widthPct > 0 && (
          <div
            className={`absolute top-0 bottom-0 rounded-full transition-all duration-200 ${
              isNeg ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
            style={{
              left: isNeg ? `${50 - widthPct}%` : '50%',
              width: `${widthPct}%`,
            }}
          />
        )}
      </div>
    </div>
  );
};

interface LiveExplorerCardProps {
  uiMode: UiMode;
  activeMode: DriveSelectMode;
  parsedCurrent: Parsed7102;
  compareRefId: OemReferenceId;
  presetsByMode: PresetsByMode;
  modeReports: [DetailedSafetyReport, DetailedSafetyReport, DetailedSafetyReport];
  chassisFeel: ChassisFeelState;
  safetyReport: DetailedSafetyReport;
  onChangeCompareRefId: (id: OemReferenceId) => void;
  onSelectMode: (mode: DriveSelectMode) => void;
}

export const LiveExplorerCard: React.FC<LiveExplorerCardProps> = ({
  uiMode,
  activeMode,
  parsedCurrent,
  compareRefId,
  presetsByMode,
  modeReports,
  chassisFeel,
  safetyReport,
  onChangeCompareRefId,
  onSelectMode,
}) => {
  const [speedKmh, setSpeedKmh] = useState<number>(102);
  const [viewMode, setViewMode] = useState<ExplorerViewMode>('zoom');

  const refParsed = useMemo(() => getOemReferenceParsed(compareRefId), [compareRefId]);

  const c14Inputs = useMemo(
    () =>
      getSamplingXUnion(
        parsedCurrent,
        refParsed,
        'curve14',
        activeMode,
        speedKmh,
        C14_TORQUE_SAMPLES,
      ),
    [parsedCurrent, refParsed, activeMode, speedKmh],
  );
  const c14Cur = useMemo(
    () =>
      sampleLayerAtSpeedAndInputs(parsedCurrent, 'curve14', activeMode, speedKmh, c14Inputs, {
        applyModeGain: true,
        applySpeedScalar: true,
      }),
    [parsedCurrent, activeMode, speedKmh, c14Inputs],
  );
  const c14Ref = useMemo(
    () =>
      sampleLayerAtSpeedAndInputs(refParsed, 'curve14', activeMode, speedKmh, c14Inputs, {
        applyModeGain: true,
        applySpeedScalar: true,
      }),
    [refParsed, activeMode, speedKmh, c14Inputs],
  );
  const c14Fan = useMemo(
    () =>
      [0, 40, 102, 150, 220].map(
        (spd) =>
          sampleLayerAtSpeedAndInputs(parsedCurrent, 'curve14', activeMode, spd, c14Inputs, {
            applyModeGain: true,
            applySpeedScalar: true,
          }).values,
      ),
    [parsedCurrent, activeMode, c14Inputs],
  );

  const c10Inputs = useMemo(
    () =>
      getSamplingXUnion(
        parsedCurrent,
        refParsed,
        'curve10',
        activeMode,
        speedKmh,
        C10_RATE_SAMPLES,
      ),
    [parsedCurrent, refParsed, activeMode, speedKmh],
  );
  const c10Cur = useMemo(
    () =>
      sampleLayerAtSpeedAndInputs(parsedCurrent, 'curve10', activeMode, speedKmh, c10Inputs, {
        applyModeGain: true,
      }),
    [parsedCurrent, activeMode, speedKmh, c10Inputs],
  );
  const c10Ref = useMemo(
    () =>
      sampleLayerAtSpeedAndInputs(refParsed, 'curve10', activeMode, speedKmh, c10Inputs, {
        applyModeGain: true,
      }),
    [refParsed, activeMode, speedKmh, c10Inputs],
  );
  const c10Fan = useMemo(
    () =>
      [6, 40, 102, 148, 220].map(
        (spd) =>
          sampleLayerAtSpeedAndInputs(parsedCurrent, 'curve10', activeMode, spd, c10Inputs, {
            applyModeGain: true,
          }).values,
      ),
    [parsedCurrent, activeMode, c10Inputs],
  );

  const curChassis = useMemo(
    () => readChassisSnapshot(parsedCurrent, activeMode),
    [parsedCurrent, activeMode],
  );
  const refChassis = useMemo(
    () => readChassisSnapshot(refParsed, activeMode),
    [refParsed, activeMode],
  );
  const verdict = useMemo(
    () => buildFeelVerdict(parsedCurrent, refParsed, activeMode, compareRefId),
    [parsedCurrent, refParsed, activeMode, compareRefId],
  );

  const c10CurValid = c10Cur.values.filter((_, i) => !c10Cur.outOfDomain[i]);
  const c10RefValid = c10Ref.values.filter((_, i) => !c10Ref.outOfDomain[i]);
  const c10CurDrop =
    speedKmh >= 40 &&
    c10CurValid.length >= 2 &&
    c10CurValid[c10CurValid.length - 1] < Math.max(...c10CurValid) - 30;
  const c10RefDrop =
    speedKmh >= 40 &&
    c10RefValid.length >= 2 &&
    c10RefValid[c10RefValid.length - 1] < Math.max(...c10RefValid) - 30;
  const c10Badge = c10CurDrop
    ? 'Cur: high-input drop'
    : c10RefDrop
      ? 'Ref: high-input drop'
      : undefined;

  const effectivePeakNm = Math.max(...safetyReport.bandEditedPeakNm);
  const chipClass = {
    emerald: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-200',
    amber: 'border-amber-500/40 bg-amber-500/15 text-amber-200',
    sky: 'border-sky-500/35 bg-sky-500/15 text-sky-200',
    rose: 'border-rose-500/40 bg-rose-500/15 text-rose-200',
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
          <Activity className="h-3.5 w-3.5 text-amber-400" />
          Explorer ({DRIVE_SELECT_LABELS[activeMode]})
        </div>
        <span
          className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
            chassisFeel.lpfAsilSyncValid
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              : 'border-rose-500/40 bg-rose-500/10 text-rose-300'
          }`}
        >
          {uiMode === 'pro'
            ? chassisFeel.lpfAsilSyncValid
              ? 'ASIL Sync ✓'
              : 'LPF Desync!'
            : chassisFeel.lpfAsilSyncValid
              ? 'LPF Sync ✓'
              : 'Needs Sync'}
        </span>
      </div>

      {/* Reference Overlay Toggle Pills (vs A/S | RS) + Curves/Delta Toggle */}
      <div className="mb-2 flex items-center justify-between gap-1.5 text-[10px]">
        <div
          role="group"
          aria-label="Compare against OEM reference"
          className="inline-flex min-w-0 items-center rounded border border-zinc-800 bg-zinc-950 p-0.5"
        >
          <span className="px-1.5 text-[9px] text-zinc-500">vs</span>
          {OEM_REFERENCE_LIST.filter((r) => r.id === 'a5_0853' || r.id === 'rs5_0848').map((r) => (
            <button
              key={r.id}
              type="button"
              title={`${r.label} — ${r.note}`}
              onClick={() => onChangeCompareRefId(r.id)}
              className={`rounded px-2 py-0.5 font-medium transition ${
                compareRefId === r.id
                  ? 'bg-sky-500 font-semibold text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              {r.id === 'rs5_0848' ? 'RS' : r.pillLabel}
            </button>
          ))}
        </div>
        <div className="flex shrink-0 rounded border border-zinc-800 bg-zinc-950 p-0.5">
          <button
            type="button"
            onClick={() => setViewMode('fixed')}
            title="Fixed Y ceiling across speeds (compare cross-speed drop cleanly)"
            className={`rounded px-1.5 py-0.5 ${
              viewMode === 'fixed' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Fixed
          </button>
          <button
            type="button"
            onClick={() => setViewMode('zoom')}
            title="Auto-zoom Y to current speed (see highway & RS curve shape clearly)"
            className={`rounded px-1.5 py-0.5 ${
              viewMode === 'zoom' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Zoom
          </button>
          <button
            type="button"
            onClick={() => setViewMode('delta')}
            title="Signed % difference vs reference curve"
            className={`rounded px-1.5 py-0.5 ${
              viewMode === 'delta' ? 'bg-emerald-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
            }`}
          >
            Delta %
          </button>
        </div>
      </div>

      {/* Dynamic Driver Character Verdict ("Why this feels better than Ref") */}
      <div className="mb-2 rounded-lg border border-zinc-800/80 bg-zinc-950/75 p-2">
        <div className="flex items-start gap-1.5 text-[10px] leading-snug text-zinc-200">
          <Sparkles className="mt-0.5 h-3 w-3 shrink-0 text-amber-400" />
          <span>{verdict.headline}</span>
        </div>
        {verdict.chips.length > 0 && (
          <div className="mt-1.5 flex flex-wrap gap-1">
            {verdict.chips.map((c) => (
              <span
                key={c.label}
                className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-semibold ${chipClass[c.tone]}`}
              >
                {c.label}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Speed Slider + Anchors */}
      <div className="mb-2 rounded-lg border border-zinc-800/70 bg-zinc-950/60 px-2 py-1.5">
        <div className="mb-1 flex items-center justify-between text-[10px]">
          <span className="text-zinc-400">
            Speed: <strong className="font-mono text-amber-300">{speedKmh} km/h</strong>
          </span>
          <div className="flex gap-1">
            {SPEED_ANCHORS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => setSpeedKmh(spd)}
                className={`rounded px-1.5 py-0.5 font-mono text-[9px] transition ${
                  speedKmh === spd
                    ? 'bg-amber-500 font-semibold text-zinc-950'
                    : 'border border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                {spd}
              </button>
            ))}
          </div>
        </div>
        <input
          aria-label="Preview vehicle speed km/h"
          type="range"
          min={0}
          max={250}
          step={1}
          value={speedKmh}
          onChange={(e) => setSpeedKmh(Number(e.target.value))}
          className="h-1.5 w-full accent-amber-400"
        />
      </div>

      {/* Two Synchronized Live Curves (Shaded Delta Ribbon + Faint All-Speed Fan) */}
      <div className="mb-2 space-y-1.5">
        {viewMode !== 'delta' && (
          <div className="flex items-center justify-end gap-3 px-0.5 text-[9px] text-zinc-400">
            <span className="flex items-center gap-1">
              <span className="inline-block h-0.5 w-3 bg-amber-400" />
              Your Tune
            </span>
            <span className="flex items-center gap-1 text-sky-300">
              <span className="inline-block h-0.5 w-3 border-t-2 border-dashed border-sky-400" />
              vs {compareRefId === 'rs5_0848' ? 'RS (0848)' : 'A/S Stock'}
            </span>
          </div>
        )}
        <MiniDualCurvePlot
          title="curve14 · Assist"
          subtitle="×gain ×spd"
          xInputs={c14Inputs}
          curValues={c14Cur.values}
          refValues={c14Ref.values}
          curOutOfDomain={c14Cur.outOfDomain}
          refOutOfDomain={c14Ref.outOfDomain}
          fanSeries={c14Fan}
          viewMode={viewMode}
          unitMode="nm"
        />
        <MiniDualCurvePlot
          title="curve10 · Active Return"
          subtitle={speedKmh > c10Cur.maxStoredSpeedKmh ? `angle→rate · @${c10Cur.maxStoredSpeedKmh} max` : 'angle→rate'}
          badge={c10Badge}
          xInputs={c10Inputs}
          curValues={c10Cur.values}
          refValues={c10Ref.values}
          curOutOfDomain={c10Cur.outOfDomain}
          refOutOfDomain={c10Ref.outOfDomain}
          fanSeries={c10Fan}
          viewMode={viewMode}
          unitMode="q10"
        />
      </div>

      {/* Zero-Centered Signed Feel Meters vs Selected Reference */}
      <div className="mb-2 space-y-1.5 rounded-lg border border-zinc-800/70 bg-zinc-950/60 p-2">
        <SignedFeelBar
          label="City Weight"
          pct={verdict.parkDeltaPct}
          maxScale={45}
          negLabel="firmer"
          posLabel="lighter"
        />
        <SignedFeelBar
          label="Corner / Hwy"
          pct={verdict.loadDeltaPct}
          maxScale={45}
          negLabel="heavier"
          posLabel="lighter"
        />
        <SignedFeelBar
          label="Road & Return"
          pct={verdict.sharpnessDeltaPct}
          maxScale={65}
          negLabel="softer"
          posLabel="sharper"
        />
      </div>

      {/* All-3 Drive Select Slot Summary Pills */}
      <div className="mb-2 grid grid-cols-3 gap-1">
        {([0, 1, 2] as DriveSelectMode[]).map((modeIdx) => {
          const sev = modeReports[modeIdx].overall.severity;
          const dotClass =
            sev === 'danger'
              ? 'bg-rose-400'
              : sev === 'warn'
                ? 'bg-amber-400'
                : 'bg-emerald-400';
          const isActive = modeIdx === activeMode;
          return (
            <button
              key={modeIdx}
              type="button"
              onClick={() => onSelectMode(modeIdx)}
              title={`${DRIVE_SELECT_LABELS[modeIdx]}: ${SLOT_SHORT_NAMES[presetsByMode[modeIdx]]} (${sev.toUpperCase()})`}
              className={`flex items-center justify-between gap-1 rounded-md border px-1.5 py-1 text-left text-[10px] transition ${
                isActive
                  ? 'border-amber-500/60 bg-amber-500/10 text-zinc-100'
                  : 'border-zinc-800 bg-zinc-950/70 text-zinc-400 hover:border-zinc-700 hover:text-zinc-200'
              }`}
            >
              <span className="truncate">
                <span className="font-semibold text-zinc-300">
                  {DRIVE_SELECT_LABELS[modeIdx][0]}:
                </span>{' '}
                {SLOT_SHORT_NAMES[presetsByMode[modeIdx]]}
              </span>
              <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${dotClass}`} />
            </button>
          );
        })}
      </div>

      {/* Real Chassis Physics vs Selected OEM Reference */}
      <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-zinc-950/70 p-2 text-center font-mono text-[10px]">
        <div title="LPF moving α (0x0264) & peak motor output">
          <div className="text-[9px] text-zinc-500">
            {uiMode === 'pro' ? 'Eff Peak' : 'Bump LPF'}
          </div>
          <div className="text-amber-300">
            {uiMode === 'pro'
              ? `${effectivePeakNm.toFixed(2)} Nm`
              : `${curChassis.lpfMovingAlpha.toFixed(2)} α`}
          </div>
        </div>
        <div title={`T3 speed damping interpolated @ 140 km/h (ref: ${refChassis.t3At140Kmh})`}>
          <div className="text-[9px] text-zinc-500">T3 @140</div>
          <div className="text-zinc-200">
            {curChassis.t3At140Kmh}{' '}
            <span className="text-[9px] text-zinc-500">/ {refChassis.t3At140Kmh}</span>
          </div>
        </div>
        <div title={`Return gain / attack (ref: ${refChassis.returnStrength}/${refChassis.returnAttack})`}>
          <div className="text-[9px] text-zinc-500">Ret G/A</div>
          <div className="text-sky-300">
            {curChassis.returnStrength}/{curChassis.returnAttack}
          </div>
        </div>
      </div>
    </div>
  );
};
