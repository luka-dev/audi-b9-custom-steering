import React, { useMemo, useState } from 'react';
import { interpPiecewiseLinear } from '../core/crc32';
import type { CurveRow } from '../core/types';

interface CurveChartProps {
  editedRow: CurveRow;
  stockRow: CurveRow;
  refLabel?: string;
  editedModeGain?: number;
  stockModeGain?: number;
  maxRecommendedY: number;
  layerLabel: string;
  modeLabel: string;
  layerId?: 'curve14' | 'curve10';
}

export const CurveChart: React.FC<CurveChartProps> = ({
  editedRow,
  stockRow,
  refLabel = 'Stock',
  editedModeGain = 128,
  stockModeGain = 128,
  maxRecommendedY,
  layerLabel,
  modeLabel,
  layerId = 'curve14',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [fixedY, setFixedY] = useState<boolean>(false);

  const width = 760;
  const height = 232;
  const padL = 52;
  const padR = 20;
  const padT = 24;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const editedScale = editedModeGain / 128;
  const stockScale = stockModeGain / 128;
  const showEffectiveGain = editedModeGain !== 128 || stockModeGain !== 128;

  const { maxX, maxY, editedPts, stockPts } = useMemo(() => {
    const editedMax = editedRow.x[editedRow.x.length - 1] || 0;
    const stockMax = stockRow.x[stockRow.x.length - 1] || 0;
    const mx = Math.max(1, editedMax, stockMax);
    const effEditedY =
      layerId === 'curve14'
        ? editedRow.x.map((xv) => interpPiecewiseLinear(editedRow.x, editedRow.y, xv * editedScale))
        : editedRow.y.map((y) => y * editedScale);
    const effStockY =
      layerId === 'curve14'
        ? stockRow.x.map((xv) => interpPiecewiseLinear(stockRow.x, stockRow.y, xv * stockScale))
        : stockRow.y.map((y) => y * stockScale);
    const my = fixedY
      ? Math.ceil((maxRecommendedY * 1.05) / 64) * 64
      : Math.ceil((Math.max(256, ...effEditedY, ...effStockY) * 1.12) / 64) * 64;

    const toSvg = (xArr: number[], rawY: number[], effY: number[]) =>
      xArr.map((xv, i) => ({
        sx: padL + (xv / mx) * plotW,
        sy: padT + plotH - Math.min(1, effY[i] / my) * plotH,
        x: xv,
        y: Math.round(effY[i]),
        rawY: rawY[i],
      }));

    return {
      maxX: mx,
      maxY: my,
      editedPts: toSvg(editedRow.x, editedRow.y, effEditedY).map((pt) => ({
        ...pt,
        refAtX: Math.round(
          layerId === 'curve14'
            ? interpPiecewiseLinear(stockRow.x, stockRow.y, pt.x * stockScale)
            : interpPiecewiseLinear(stockRow.x, stockRow.y, pt.x) * stockScale,
        ),
      })),
      stockPts: toSvg(stockRow.x, stockRow.y, effStockY),
    };
  }, [editedRow, stockRow, editedScale, stockScale, layerId, maxRecommendedY, fixedY, plotW, plotH]);

  const toPath = (pts: { sx: number; sy: number }[]) =>
    pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.sx.toFixed(1)} ${p.sy.toFixed(1)}`).join(' ');

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(maxY * t));
  const recLineY = padT + plotH - (maxRecommendedY / maxY) * plotH;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-zinc-200">
            {layerLabel} · {modeLabel} · {editedRow.speedKmh} km/h
          </span>
          <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[11px] text-zinc-400">
            0x{editedRow.offset.toString(16).toUpperCase()}
          </span>
        </div>
        <div className="flex items-center gap-4 text-[11px] text-zinc-400">
          <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setFixedY(true)}
              className={`rounded px-1.5 py-0.5 ${
                fixedY ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Keep Y-axis scale locked across all speed rows for direct comparison"
            >
              Fixed Y
            </button>
            <button
              type="button"
              onClick={() => setFixedY(false)}
              className={`rounded px-1.5 py-0.5 ${
                !fixedY ? 'bg-sky-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
              title="Auto-zoom Y-axis to current speed row peak"
            >
              Zoom Y
            </button>
          </div>
          <span className="flex items-center gap-1.5 text-sky-300">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-sky-400" />
            {refLabel}{stockModeGain !== 128 ? ` (×${stockScale.toFixed(2)})` : ''}
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-amber-400" />
            {layerId === 'curve14'
              ? `Effective (${showEffectiveGain ? `×${editedScale.toFixed(2)} · ` : ''}${(maxY / 1024).toFixed(2)} Nm scale)`
              : `Effective Vel (${showEffectiveGain ? `×${editedScale.toFixed(2)}` : 'Q10'})`}
          </span>
        </div>
      </div>

      <div className="relative">
        <svg viewBox={`0 0 ${width} ${height}`} className="h-56 w-full overflow-visible select-none">
          {/* Top axis title row (strictly above plot area so curve lines never collide) */}
          <text
            x={padL}
            y={12}
            textAnchor="start"
            className="fill-zinc-400 font-mono text-[10px]"
          >
            {layerId === 'curve14'
              ? '↑ Y: Motor Assist Output (Q10 · 1024 = 1.00 Nm)'
              : '↑ Y: Return Target Rate (Q10 · sub_3E428)'}
          </text>
          <text
            x={width - padR}
            y={12}
            textAnchor="end"
            className="fill-emerald-500/80 font-mono text-[9px]"
          >
            Recommended ceiling: {maxRecommendedY}
          </text>

          {yTicks.map((yt) => {
            const sy = padT + plotH - (yt / maxY) * plotH;
            return (
              <g key={yt}>
                <line
                  x1={padL}
                  y1={sy}
                  x2={width - padR}
                  y2={sy}
                  stroke="#27272a"
                  strokeWidth={1}
                />
                <text
                  x={padL - 8}
                  y={sy + 3}
                  textAnchor="end"
                  className="fill-zinc-500 font-mono text-[10px]"
                >
                  {yt}
                </text>
              </g>
            );
          })}

          {/* Safe ceiling reference line (shown when inside zoomed band range) */}
          {maxRecommendedY <= maxY && (
            <line
              x1={padL}
              y1={recLineY}
              x2={width - padR}
              y2={recLineY}
              stroke="#059669"
              strokeWidth={1}
              strokeDasharray="3 3"
              opacity={0.55}
            />
          )}

          {editedPts.map((pt, i) => (
            <text
              key={`xt-${i}`}
              x={pt.sx}
              y={height - 25}
              textAnchor="middle"
              className="fill-zinc-500 font-mono text-[9px]"
            >
              {i % 2 === 0 || i === editedPts.length - 1 ? pt.x : ''}
            </text>
          ))}

          {/* X-axis label centered cleanly below X tick numbers */}
          <text
            x={padL + plotW / 2}
            y={height - 6}
            textAnchor="middle"
            className="fill-zinc-400 font-mono text-[10px]"
          >
            {layerId === 'curve14'
              ? `X → Driver Torsion-Bar Torque (0..${maxX} Q10 = 0..${(maxX / 1024).toFixed(2)} Nm @ ${editedRow.speedKmh} km/h)`
              : `X → Steering Angle |°| (0..${maxX} = 0..${(maxX / 10).toFixed(0)}° @ ${editedRow.speedKmh} km/h)`}
          </text>

          {/* Reference curve */}
          <path
            d={toPath(stockPts)}
            fill="none"
            stroke="#38bdf8"
            strokeOpacity={0.85}
            strokeWidth={1.85}
            strokeDasharray="4 4"
          />

          {/* Edited curve */}
          <path d={toPath(editedPts)} fill="none" stroke="#fbbf24" strokeWidth={2.5} />

          {/* Interactive vertices */}
          {editedPts.map((pt, i) => {
            const diff = pt.y - pt.refAtX;
            const isHovered = hoverIdx === i;
            return (
              <g
                key={`pt-${i}`}
                onMouseEnter={() => setHoverIdx(i)}
                onMouseLeave={() => setHoverIdx(null)}
                className="cursor-pointer"
              >
                <circle
                  cx={pt.sx}
                  cy={pt.sy}
                  r={isHovered ? 5.5 : 3.5}
                  className={
                    diff > 0
                      ? 'fill-emerald-400'
                      : diff < 0
                        ? 'fill-amber-400'
                        : 'fill-zinc-300'
                  }
                  stroke="#09090b"
                  strokeWidth={1.5}
                />
                <circle cx={pt.sx} cy={pt.sy} r={12} fill="transparent" />
              </g>
            );
          })}
        </svg>

        {hoverIdx !== null && editedPts[hoverIdx] && (
          <div className="pointer-events-none absolute top-2 right-2 rounded-lg border border-zinc-700 bg-zinc-950/95 px-2.5 py-1.5 font-mono text-[11px] shadow-lg">
            <div className="text-zinc-400">
              Point #{hoverIdx} · X = <span className="text-zinc-100">{editedPts[hoverIdx].x}</span>
            </div>
            <div className="text-zinc-400">
              {refLabel}: <span className="text-zinc-200">{editedPts[hoverIdx].refAtX}</span>{' '}
              {layerId === 'curve14'
                ? `(${(editedPts[hoverIdx].refAtX / 1024).toFixed(2)} Nm)`
                : 'Q10'}
            </div>
            <div className="text-amber-400">
              Effective: <span className="font-bold">{editedPts[hoverIdx].y}</span>{' '}
              {layerId === 'curve14'
                ? `(${(editedPts[hoverIdx].y / 1024).toFixed(2)} Nm)`
                : 'Q10'}
              {editedModeGain !== 128 && (
                <span className="ml-1 text-zinc-400">[raw {editedPts[hoverIdx].rawY}]</span>
              )}
              {editedPts[hoverIdx].y !== editedPts[hoverIdx].refAtX && (
                <span
                  className={`ml-1.5 ${
                    editedPts[hoverIdx].y > editedPts[hoverIdx].refAtX
                      ? 'text-emerald-400'
                      : 'text-amber-400'
                  }`}
                >
                  {editedPts[hoverIdx].y > editedPts[hoverIdx].refAtX ? '+' : ''}
                  {editedPts[hoverIdx].y - editedPts[hoverIdx].refAtX}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
