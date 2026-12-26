import React, { useMemo, useState } from 'react';
import type { CurveRow } from '../core/types';

interface CurveChartProps {
  editedRow: CurveRow;
  stockRow: CurveRow;
  maxRecommendedY: number;
  layerLabel: string;
  modeLabel: string;
  layerId?: 'curve14' | 'curve10';
}

export const CurveChart: React.FC<CurveChartProps> = ({
  editedRow,
  stockRow,
  maxRecommendedY,
  layerLabel,
  modeLabel,
  layerId = 'curve14',
}) => {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const width = 760;
  const height = 232;
  const padL = 52;
  const padR = 20;
  const padT = 24;
  const padB = 46;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const { maxX, maxY, editedPts, stockPts } = useMemo(() => {
    const editedMax = editedRow.x[editedRow.x.length - 1] || 0;
    const stockMax = stockRow.x[stockRow.x.length - 1] || 0;
    const mx = Math.max(1, editedMax, stockMax);
    const allY = [...editedRow.y, ...stockRow.y, maxRecommendedY, 1024];
    const my = Math.max(...allY);

    const toSvg = (xArr: number[], yArr: number[]) =>
      xArr.map((xv, i) => ({
        sx: padL + (xv / mx) * plotW,
        sy: padT + plotH - (yArr[i] / my) * plotH,
        x: xv,
        y: yArr[i],
      }));

    return {
      maxX: mx,
      maxY: my,
      editedPts: toSvg(editedRow.x, editedRow.y),
      stockPts: toSvg(stockRow.x, stockRow.y),
    };
  }, [editedRow, stockRow, maxRecommendedY, plotW, plotH]);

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
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-zinc-500" />
            Stock
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-amber-400" />
            {layerId === 'curve14'
              ? `Edited (Q10 · ${(maxY / 1024).toFixed(1)} Nm scale)`
              : `Edited (Angular Vel Target Q10)`}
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
              : '↑ Y: Velocity Loop Output (Q10)'}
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

          {/* Safe ceiling reference line */}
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
              : `X → Steering Rate / Demand Input (0..${maxX} @ ${editedRow.speedKmh} km/h)`}
          </text>

          {/* Stock curve */}
          <path
            d={toPath(stockPts)}
            fill="none"
            stroke="#71717a"
            strokeWidth={1.75}
            strokeDasharray="4 4"
          />

          {/* Edited curve */}
          <path d={toPath(editedPts)} fill="none" stroke="#fbbf24" strokeWidth={2.5} />

          {/* Interactive vertices */}
          {editedPts.map((pt, i) => {
            const diff = pt.y - (stockPts[i]?.y ?? pt.y);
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
              Stock: <span className="text-zinc-200">{stockPts[hoverIdx].y}</span> (
              {(stockPts[hoverIdx].y / 1024).toFixed(2)} Nm)
            </div>
            <div className="text-amber-400">
              Edited: <span className="font-bold">{editedPts[hoverIdx].y}</span> (
              {(editedPts[hoverIdx].y / 1024).toFixed(2)} Nm)
              {editedPts[hoverIdx].y !== stockPts[hoverIdx].y && (
                <span className="ml-1.5 text-emerald-400">
                  {editedPts[hoverIdx].y > stockPts[hoverIdx].y ? '+' : ''}
                  {editedPts[hoverIdx].y - stockPts[hoverIdx].y}
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
