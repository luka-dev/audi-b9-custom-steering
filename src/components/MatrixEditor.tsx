import React, { useEffect, useState } from 'react';
import { interpPiecewiseLinear } from '../core/crc32';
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
  const committedByEnterRef = React.useRef<boolean>(false);
  useEffect(() => {
    setDraft(String(val));
  }, [val]);

  const commit = () => {
    const parsed = parseInt(draft, 10);
    if (Number.isNaN(parsed)) {
      setDraft(String(val));
      return;
    }
    const clamped = Math.max(0, Math.min(hardMaxY, parsed));
    setDraft(String(clamped));
    if (clamped !== val) {
      onCommit(clamped);
    }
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
      onFocus={() => {
        committedByEnterRef.current = false;
        onFocus();
      }}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => {
        if (committedByEnterRef.current) {
          committedByEnterRef.current = false;
          return;
        }
        commit();
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          committedByEnterRef.current = true;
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
  modeGainValue?: number;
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
  modeGainValue = 128,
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
            {layerId === 'curve14' ? '→ Torque on Wheel (Nm)' : '→ Steering Angle (0.1°)'}
          </span>
          <span>
            {layerId === 'curve14'
              ? 'Cells: Motor Assist (1024 = 1.00 Nm, higher = lighter) · Color = % change vs stock'
              : 'Cells: Active Return Target Rate (Q10 · 0 km/h locked at 0) · Color = % change vs stock'}
          </span>
          {modeGainValue !== 128 && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
              ECU Gain: ×{(modeGainValue / 128).toFixed(2)} (applied in chart &amp; rack)
            </span>
          )}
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
                    const relShift =
                      baseVal > 0
                        ? Math.abs(delta) / baseVal
                        : Math.abs(delta) / Math.max(1, hardMaxY * 0.25);
                    const deltaAlpha = (0.07 + Math.min(1, relShift / 0.35) * 0.38).toFixed(3);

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
                              delta === 0
                                ? 'transparent'
                                : delta > 0
                                  ? `rgba(16, 185, 129, ${deltaAlpha})`
                                  : `rgba(245, 158, 11, ${deltaAlpha})`,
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
                                  : modeGainValue !== 128
                                    ? layerId === 'curve14'
                                      ? `ECU X×${(modeGainValue / 128).toFixed(2)}: ${Math.round(interpPiecewiseLinear(row.x, row.y, row.x[pIdx] * (modeGainValue / 128)))} Q10`
                                      : `Effective (×${(modeGainValue / 128).toFixed(2)}): ${Math.round((val * modeGainValue) / 128)}`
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
