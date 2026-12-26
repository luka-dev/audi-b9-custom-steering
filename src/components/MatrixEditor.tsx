import React, { useEffect, useState } from 'react';
import { clampSafeCurveCell } from '../core/safetyLimits';
import type { CurveLayerId, CurveRow } from '../core/types';

interface CellDraftInputProps {
  ariaLabel: string;
  val: number;
  hardMaxY: number;
  disabled: boolean;
  ringClass: string;
  textClass: string;
  title?: string;
  onFocus: () => void;
  onCommit: (nextVal: number) => void;
}

const CellDraftInput: React.FC<CellDraftInputProps> = ({
  ariaLabel,
  val,
  hardMaxY,
  disabled,
  ringClass,
  textClass,
  title,
  onFocus,
  onCommit,
}) => {
  const [draft, setDraft] = useState<string>(String(val));
  useEffect(() => {
    setDraft(String(val));
  }, [val]);

  const commit = () => {
    const parsed = parseInt(draft, 10);
    if (Number.isNaN(parsed)) {
      setDraft(String(val));
      return;
    }
    onCommit(parsed);
  };

  return (
    <input
      aria-label={ariaLabel}
      type="number"
      min={0}
      max={hardMaxY}
      disabled={disabled}
      title={title}
      value={draft}
      onFocus={onFocus}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          commit();
          e.currentTarget.blur();
        }
      }}
      className={`w-full rounded border bg-transparent px-1 py-0.5 text-right outline-none disabled:cursor-not-allowed disabled:opacity-60 ${ringClass} ${textClass}`}
    />
  );
};

interface MatrixEditorProps {
  layerId?: CurveLayerId;
  editedRows: CurveRow[];
  stockRows: CurveRow[];
  selectedBand: number;
  showDelta: boolean;
  hardMaxY: number;
  onSelectBand: (band: number) => void;
  onCellChange: (rowIndex: number, pointIndex: number, value: number) => void;
  onScaleBand: (band: number, factor: number) => void;
  onResetBand: (band: number) => void;
}

export const MatrixEditor: React.FC<MatrixEditorProps> = ({
  layerId = 'curve14',
  editedRows,
  stockRows,
  selectedBand,
  showDelta,
  hardMaxY,
  onSelectBand,
  onCellChange,
  onScaleBand,
  onResetBand,
}) => {
  const colHeaders = editedRows[selectedBand]?.x ?? editedRows[0]?.x ?? [];
  const selectedSpeed = editedRows[selectedBand]?.speedKmh ?? 0;

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-200">
            ↓ Speed ({layerId === 'curve14' ? '0..250' : '0..220'} km/h)
          </span>
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-200">
            {layerId === 'curve14' ? '→ Torque on Wheel (Nm)' : '→ Steering Rate (X)'}
          </span>
          <span>
            {layerId === 'curve14'
              ? 'Cells: Motor Assist (1024 = 1.00 Nm, higher = lighter)'
              : 'Cells: Velocity Loop Output (Q10 · 0 km/h locked at 0)'}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="text-zinc-500">Selected band ({editedRows[selectedBand]?.speedKmh} km/h):</span>
          <button
            type="button"
            onClick={() => onScaleBand(selectedBand, 0.95)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] hover:border-amber-500/60 hover:text-amber-300"
          >
            -5%
          </button>
          <button
            type="button"
            onClick={() => onScaleBand(selectedBand, 0.98)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] hover:border-amber-500/60 hover:text-amber-300"
          >
            -2%
          </button>
          <button
            type="button"
            onClick={() => onScaleBand(selectedBand, 1.02)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] hover:border-emerald-500/60 hover:text-emerald-300"
          >
            +2%
          </button>
          <button
            type="button"
            onClick={() => onScaleBand(selectedBand, 1.05)}
            className="rounded border border-zinc-700 bg-zinc-800 px-2 py-0.5 font-mono text-[11px] hover:border-emerald-500/60 hover:text-emerald-300"
          >
            +5%
          </button>
          <button
            type="button"
            onClick={() => onResetBand(selectedBand)}
            className="rounded border border-zinc-700 bg-zinc-800/70 px-2 py-0.5 text-[11px] text-zinc-400 hover:text-zinc-100"
          >
            Reset Row
          </button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full border-collapse font-mono text-[11px]">
          <thead>
            <tr className="border-b border-zinc-800 text-zinc-500">
              <th
                className="sticky left-0 z-10 bg-zinc-900 px-2 py-1.5 text-left font-medium whitespace-nowrap"
                title={
                  layerId === 'curve14'
                    ? 'Rows = Vehicle speed (km/h); Columns = Torsion-bar steering torque X breakpoints (for selected speed row)'
                    : 'Rows = Vehicle speed (km/h); Columns = Steering rate / demand X breakpoints (for selected speed row)'
                }
              >
                <div>Speed ↓ \ {layerId === 'curve14' ? 'Torque →' : 'Rate →'}</div>
                <div className="text-[9px] font-normal text-zinc-500">
                  X axis @ {selectedSpeed} km/h
                </div>
              </th>
              {colHeaders.map((xVal, i) => (
                <th key={`h-${i}`} className="min-w-[58px] px-1 py-1.5 text-right font-normal whitespace-nowrap">
                  <div className="text-[9px] text-zinc-500">X{i}</div>
                  {layerId === 'curve14' && (
                    <div className="text-[10px] font-medium text-amber-300/90">
                      {(xVal / 1024).toFixed(2)} Nm
                    </div>
                  )}
                  <div className="text-[10px] text-zinc-400">{xVal}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {editedRows.map((row, band) => {
              const stockRow = stockRows[band];
              const isSelected = band === selectedBand;
              const isZeroBand = row.y.every((v) => v === 0) && stockRow.y.every((v) => v === 0);

              return (
                <tr
                  key={row.rowIndex}
                  onClick={() => onSelectBand(band)}
                  className={`cursor-pointer border-b border-zinc-800/60 transition-colors ${
                    isSelected ? 'bg-amber-500/10' : 'hover:bg-zinc-800/40'
                  }`}
                >
                  <td
                    className={`sticky left-0 z-10 px-2 py-1 whitespace-nowrap ${
                      isSelected ? 'bg-zinc-900 font-semibold text-amber-400' : 'bg-zinc-900 text-zinc-300'
                    }`}
                  >
                    {row.speedKmh} km/h
                    {isZeroBand && (
                      <span className="ml-1 text-[9px] text-zinc-600" title="Stock band 0 is 0">
                        (0)
                      </span>
                    )}
                  </td>
                  {row.y.map((val, pIdx) => {
                    const baseVal = stockRow.y[pIdx];
                    const delta = val - baseVal;
                    const ratio = Math.min(1, val / Math.max(1, hardMaxY * 0.72));
                    const heatRgb =
                      ratio < 0.35
                        ? `rgba(234, 179, 8, ${(0.08 + ratio * 0.4).toFixed(3)})`
                        : ratio < 0.7
                          ? `rgba(132, 204, 22, ${(0.1 + (ratio - 0.35) * 0.45).toFixed(3)})`
                          : `rgba(56, 189, 248, ${(0.14 + (ratio - 0.7) * 0.55).toFixed(3)})`;

                    let ringClass = 'border-transparent focus:border-amber-400';
                    let textClass = 'text-zinc-100';
                    if (delta < 0) {
                      ringClass = 'border-amber-500/40 focus:border-amber-400';
                      textClass = 'text-amber-300';
                    } else if (delta > 0) {
                      ringClass = 'border-emerald-500/40 focus:border-emerald-400';
                      textClass = 'text-emerald-300';
                    }

                    return (
                      <td key={`${row.rowIndex}-${pIdx}`} className="p-0.5">
                        <div
                          className="rounded px-0.5 py-0.5"
                          style={{
                            backgroundColor:
                              delta !== 0
                                ? delta > 0
                                  ? 'rgba(16, 185, 129, 0.14)'
                                  : 'rgba(245, 158, 11, 0.14)'
                                : val === 0
                                  ? 'transparent'
                                  : heatRgb,
                          }}
                        >
                          <CellDraftInput
                            ariaLabel={`${layerId} ${row.speedKmh} km/h X${pIdx}`}
                            val={val}
                            hardMaxY={hardMaxY}
                            disabled={
                              (layerId === 'curve14' && pIdx === 0) ||
                              (layerId === 'curve10' && band === 0)
                            }
                            title={
                              layerId === 'curve14' && pIdx === 0
                                ? 'Locked at 0 to prevent center pull'
                                : layerId === 'curve10' && band === 0
                                  ? 'Locked at 0 km/h to prevent idle shudder'
                                  : undefined
                            }
                            ringClass={ringClass}
                            textClass={textClass}
                            onFocus={() => onSelectBand(band)}
                            onCommit={(parsed) => {
                              const safeVal = clampSafeCurveCell(layerId, band, pIdx, parsed);
                              onCellChange(row.rowIndex, pIdx, safeVal);
                            }}
                          />
                          {showDelta && delta !== 0 && (
                            <div
                              className={`pr-1 text-right text-[9px] leading-none ${
                                delta > 0 ? 'text-emerald-400' : 'text-amber-400'
                              }`}
                            >
                              {delta > 0 ? `+${delta}` : delta}
                            </div>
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
