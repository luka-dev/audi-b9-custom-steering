import React, { useEffect, useRef, useState } from 'react';
import {
  applySculptDelta,
  buildSculptFootprint,
  cividisColor,
  computeRampRect,
  computeSmoothBrush,
  effortInk,
  effortWeight,
  isCellLocked,
  type CellBatchEdit,
  type HeatmapColorMode,
  type MatrixEditTool,
  type SculptNeighbor,
  type SmoothDir,
} from '../core/brushTools';
import { interpPiecewiseLinear } from '../core/crc32';
import { clampSafeCurveCell } from '../core/safetyLimits';
import type { CurveLayerId, CurveRow } from '../core/types';

// Module-level stroke counter so Undo coalesce keys never collide after remounts (M3).
let globalStrokeSeq = 1;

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
  const committedByEnterRef = useRef<boolean>(false);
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
  onCellsBatchChange: (edits: CellBatchEdit[], coalesceKey?: string) => void;
  onStrokeEnd?: () => void;
  onCancelStroke?: (strokeKey: string) => void;
  onScaleBand: (band: number, factor: number) => void;
  onResetBand: (band: number) => void;
}

type DragState =
  | {
      mode: 'sculpt';
      pointerId: number;
      y0: number;
      strokeKey: string;
      footprint: SculptNeighbor[];
    }
  | {
      mode: 'smooth';
      pointerId: number;
      strokeKey: string;
      lastKey: string;
    }
  | {
      mode: 'ramp';
      pointerId: number;
      b0: number;
      p0: number;
      b1: number;
      p1: number;
      strokeKey: string;
    };

const TOOL_OPTIONS: { id: MatrixEditTool; label: string; hint: string }[] = [
  { id: 'numbers', label: '123 Numbers', hint: 'Exact numeric table editing' },
  { id: 'sculpt', label: '↕ Sculpt', hint: 'Drag any cell up/down with radial feather (hold Shift for ×0.1)' },
  { id: 'smooth', label: '≈ Smooth', hint: 'Paint across cells to soften transitions' },
  { id: 'ramp', label: '↗ Ramp', hint: 'Drag A→B rectangle for a linear gradient' },
];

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
  onCellsBatchChange,
  onStrokeEnd,
  onCancelStroke,
  onScaleBand,
  onResetBand,
}) => {
  const [tool, setTool] = useState<MatrixEditTool>('numbers');
  const [feather, setFeather] = useState<number>(1);
  const [strength, setStrength] = useState<number>(0.45);
  const [smoothDir, setSmoothDir] = useState<SmoothDir>('both');
  const [colorMode, setColorMode] = useState<HeatmapColorMode>('effort');
  const [selCol, setSelCol] = useState<number>(4);
  const [rampBox, setRampBox] = useState<{ b0: number; p0: number; b1: number; p1: number } | null>(
    null,
  );
  const [hoverCell, setHoverCell] = useState<{ b: number; p: number } | null>(null);
  const [measuredWidth, setMeasuredWidth] = useState<number>(720);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const svgWrapRef = useRef<HTMLDivElement | null>(null);
  const rowsRef = useRef<CurveRow[]>(editedRows);
  const dragRef = useRef<DragState | null>(null);
  const rafRef = useRef<number | null>(null);
  const onStrokeEndRef = useRef<(() => void) | undefined>(onStrokeEnd);
  const onCancelStrokeRef = useRef<((strokeKey: string) => void) | undefined>(onCancelStroke);
  const activeListenersRef = useRef<{
    move: ((ev: PointerEvent) => void) | null;
    up: ((ev: PointerEvent) => void) | null;
    cancel: ((ev: PointerEvent) => void) | null;
    blur: (() => void) | null;
    keydown: ((ev: KeyboardEvent) => void) | null;
  }>({ move: null, up: null, cancel: null, blur: null, keydown: null });

  // Sync refs in effects instead of during render (L10).
  useEffect(() => {
    rowsRef.current = editedRows;
  }, [editedRows]);

  useEffect(() => {
    onStrokeEndRef.current = onStrokeEnd;
  }, [onStrokeEnd]);

  useEffect(() => {
    onCancelStrokeRef.current = onCancelStroke;
  }, [onCancelStroke]);

  const cancelPendingRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const detachDragListeners = () => {
    cancelPendingRaf();
    const l = activeListenersRef.current;
    if (l.move) {
      window.removeEventListener('pointermove', l.move);
      l.move = null;
    }
    if (l.up) {
      window.removeEventListener('pointerup', l.up);
      l.up = null;
    }
    if (l.cancel) {
      window.removeEventListener('pointercancel', l.cancel);
      l.cancel = null;
    }
    if (l.blur) {
      window.removeEventListener('blur', l.blur);
      l.blur = null;
    }
    if (l.keydown) {
      window.removeEventListener('keydown', l.keydown);
      l.keydown = null;
    }
  };

  const endActiveDrag = () => {
    detachDragListeners();
    dragRef.current = null;
    setRampBox(null);
    onStrokeEndRef.current?.();
  };

  useEffect(() => {
    return () => {
      detachDragListeners();
      dragRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Cancel any active drag if the user switches layer or Drive Select mode (L8).
  const firstRowIdx = editedRows[0]?.rowIndex ?? -1;
  useEffect(() => {
    if (dragRef.current) {
      endActiveDrag();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layerId, firstRowIdx, tool]);

  // Track rendered SVG container width so glyphs are never horizontally distorted (M7).
  useEffect(() => {
    const el = svgWrapRef.current;
    if (!el || tool === 'numbers') return;
    const updateWidth = () => {
      const w = Math.round(el.getBoundingClientRect().width);
      if (w > 0) setMeasuredWidth(w);
    };
    updateWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(updateWidth);
    ro.observe(el);
    return () => ro.disconnect();
  }, [tool]);

  const numBands = editedRows.length;
  const numCols = editedRows[0]?.y.length ?? 0;

  // Early return for empty arrays (L9).
  if (numBands === 0 || numCols === 0) {
    return (
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 text-xs text-zinc-400">
        No curve data available.
      </div>
    );
  }

  const colHeaders = editedRows[selectedBand]?.x ?? editedRows[0].x;
  const selectedSpeed = editedRows[selectedBand]?.speedKmh ?? 0;
  const safeSelCol = Math.min(Math.max(0, selCol), numCols - 1);

  const isCurve14 = layerId === 'curve14';
  const xUnitLabel = isCurve14 ? 'Torque (Nm)' : 'Steering Angle (0.1°)';
  const smoothXLabel = isCurve14 ? 'torque' : 'angle';
  const lessXLabel = isCurve14 ? 'LessTrq' : 'LessAng';
  const moreXLabel = isCurve14 ? 'MoreTrq' : 'MoreAng';
  const effortLegend = isCurve14
    ? 'Blue = lighter (more boost) · Yellow = heavier (less boost)'
    : 'Blue = faster return rate · Yellow = slower return rate';
  const deltaLegend = isCurve14
    ? 'Emerald = +assist · Amber = heavier vs stock'
    : 'Emerald = +return rate · Amber = slower vs stock';

  const paletteMaxRef = Math.max(
    1024,
    ...editedRows.flatMap((r) => r.y),
    ...stockRows.flatMap((r) => r.y),
  );

  const emitBatch = (edits: CellBatchEdit[], strokeKey: string) => {
    if (edits.length === 0) return;
    onCellsBatchChange(edits, strokeKey);
  };

  const clientToCell = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    const b = Math.max(0, Math.min(numBands - 1, Math.floor(((clientY - rect.top) / rect.height) * numBands)));
    const p = Math.max(0, Math.min(numCols - 1, Math.floor(((clientX - rect.left) / rect.width) * numCols)));
    return { b, p };
  };

  const attachDragListeners = (
    pointerId: number,
    onMove: (ev: PointerEvent) => void,
    onFinish?: () => void,
  ) => {
    const move = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      if (ev.buttons === 0) {
        endActiveDrag();
        return;
      }
      onMove(ev);
    };
    const up = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      detachDragListeners();
      onFinish?.();
      dragRef.current = null;
      setRampBox(null);
      onStrokeEndRef.current?.();
    };
    const cancel = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return;
      endActiveDrag();
    };
    const blur = () => {
      endActiveDrag();
    };
    const keydown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        const active = dragRef.current;
        detachDragListeners();
        dragRef.current = null;
        setRampBox(null);
        if (active) {
          onCancelStrokeRef.current?.(active.strokeKey);
        } else {
          onStrokeEndRef.current?.();
        }
      }
    };
    activeListenersRef.current = { move, up, cancel, blur, keydown };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('blur', blur);
    window.addEventListener('keydown', keydown);
  };

  const handleHeatmapDown = (e: React.PointerEvent<SVGRectElement>, band: number, col: number) => {
    if (e.button !== 0) return; // Primary button only (H3)
    if (dragRef.current) return; // Ignore second finger/pointer mid-drag (H3)

    onSelectBand(band);
    setSelCol(col);
    if (tool === 'numbers') return;
    // Ignore pointer-down on locked cells so feather/ramp never touch neighbors or anchor at 0 (H4/M1).
    if (isCellLocked(layerId, band, col)) return;

    e.preventDefault();
    const pointerId = e.pointerId;
    const strokeKey = `stroke:${layerId}-${globalStrokeSeq++}`;
    const liveRows = rowsRef.current;

    if (tool === 'sculpt') {
      const footprint = buildSculptFootprint(liveRows, band, col, feather, layerId);
      if (footprint.length === 0) return;
      dragRef.current = { mode: 'sculpt', pointerId, y0: e.clientY, strokeKey, footprint };
      const baseStepPerPx = Math.max(6, Math.round(paletteMaxRef / 210));
      attachDragListeners(pointerId, (ev) => {
        const d = dragRef.current;
        if (!d || d.mode !== 'sculpt') return;
        const mult = ev.shiftKey ? 0.1 : 1; // Shift = fine sculpt (L2)
        const deltaY = (d.y0 - ev.clientY) * baseStepPerPx * mult;
        cancelPendingRaf();
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          emitBatch(applySculptDelta(d.footprint, deltaY, layerId), d.strokeKey);
        });
      });
      return;
    }

    if (tool === 'smooth') {
      const startKey = `${band}:${col}`;
      dragRef.current = { mode: 'smooth', pointerId, strokeKey, lastKey: startKey };
      emitBatch(computeSmoothBrush(liveRows, band, col, feather, strength, smoothDir, layerId), strokeKey);
      attachDragListeners(pointerId, (ev) => {
        const d = dragRef.current;
        if (!d || d.mode !== 'smooth') return;
        const at = clientToCell(ev.clientX, ev.clientY);
        if (!at) return;
        const cellKey = `${at.b}:${at.p}`;
        if (cellKey === d.lastKey) return; // Apply once per entered cell (M2)
        d.lastKey = cellKey;
        cancelPendingRaf();
        rafRef.current = window.requestAnimationFrame(() => {
          rafRef.current = null;
          emitBatch(
            computeSmoothBrush(rowsRef.current, at.b, at.p, feather, strength, smoothDir, layerId),
            d.strokeKey,
          );
        });
      });
      return;
    }

    if (tool === 'ramp') {
      dragRef.current = { mode: 'ramp', pointerId, b0: band, p0: col, b1: band, p1: col, strokeKey };
      setRampBox({ b0: band, p0: col, b1: band, p1: col });
      attachDragListeners(
        pointerId,
        (ev) => {
          const d = dragRef.current;
          if (!d || d.mode !== 'ramp') return;
          const at = clientToCell(ev.clientX, ev.clientY);
          if (!at) return;
          d.b1 = at.b;
          d.p1 = at.p;
          setRampBox({ b0: d.b0, p0: d.p0, b1: at.b, p1: at.p });
        },
        () => {
          const d = dragRef.current;
          if (d && d.mode === 'ramp' && (d.b1 !== d.b0 || d.p1 !== d.p0)) {
            emitBatch(computeRampRect(rowsRef.current, d.b0, d.p0, d.b1, d.p1, layerId), d.strokeKey);
          }
        },
      );
    }
  };

  // Keyboard navigation & nudge on interactive heatmap (M8).
  const handleHeatmapKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      onSelectBand(Math.max(0, selectedBand - 1));
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      onSelectBand(Math.min(numBands - 1, selectedBand + 1));
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault();
      setSelCol((c) => Math.max(0, c - 1));
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      setSelCol((c) => Math.min(numCols - 1, c + 1));
    } else if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
      if (isCellLocked(layerId, selectedBand, safeSelCol)) return;
      e.preventDefault();
      const sign = e.key === '+' || e.key === '=' ? 1 : -1;
      const step = e.shiftKey ? 5 : 25;
      const curRow = editedRows[selectedBand];
      if (!curRow) return;
      const next = clampSafeCurveCell(layerId, selectedBand, safeSelCol, curRow.y[safeSelCol] + sign * step);
      emitBatch(
        [{ rowIndex: curRow.rowIndex, pointIndex: safeSelCol, value: next }],
        `stroke:${layerId}-kbd-${globalStrokeSeq++}`,
      );
    }
  };

  const renderNeighborChip = (label: string, targetVal: number | undefined, currentVal: number) => {
    const diff = targetVal === undefined ? null : targetVal - currentVal;
    const diffColor =
      diff === null || diff === 0
        ? 'text-zinc-500'
        : diff > 0
          ? 'text-emerald-400'
          : 'text-amber-400';
    return (
      <div className="flex items-center gap-1.5 rounded border border-zinc-800 bg-zinc-950/80 px-2 py-1 font-mono text-[10px]">
        <span className="text-zinc-500">{label}</span>
        <span className="text-zinc-200">{targetVal ?? '—'}</span>
        {diff !== null && diff !== 0 && (
          <span className={diffColor}>{diff > 0 ? `+${diff}` : diff}</span>
        )}
      </div>
    );
  };

  // Match SVG viewBox to measured rendered width so text stays undistorted (M7).
  const cellH = 34;
  const svgW = Math.max(600, measuredWidth);
  const cellW = svgW / numCols;
  const svgH = numBands * cellH;
  const activeVal = editedRows[selectedBand]?.y[safeSelCol] ?? 0;

  // Live ramp preview map before pointer release
  const rampPreviewMap = new Map<string, number>();
  if (rampBox && (rampBox.b1 !== rampBox.b0 || rampBox.p1 !== rampBox.p0)) {
    const previewEdits = computeRampRect(
      editedRows,
      rampBox.b0,
      rampBox.p0,
      rampBox.b1,
      rampBox.p1,
      layerId,
    );
    for (const ed of previewEdits) {
      rampPreviewMap.set(`${ed.rowIndex}:${ed.pointIndex}`, ed.value);
    }
  }

  // Hover footprint preview for sculpt / smooth brushes
  const hoverFootprint = new Map<string, number>();
  if (
    hoverCell &&
    (tool === 'sculpt' || tool === 'smooth') &&
    !isCellLocked(layerId, hoverCell.b, hoverCell.p)
  ) {
    const fp = buildSculptFootprint(editedRows, hoverCell.b, hoverCell.p, feather, layerId);
    for (const n of fp) {
      hoverFootprint.set(`${n.band}:${n.pointIdx}`, n.weight);
    }
  }

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-3">
      {/* Row 1: Axis hints + Tool switcher + Band quick actions */}
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-zinc-400">
          <div className="flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]" role="group" aria-label="Matrix edit tool">
            {TOOL_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={tool === opt.id}
                title={opt.hint}
                onClick={() => setTool(opt.id)}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  tool === opt.id
                    ? opt.id === 'numbers'
                      ? 'bg-zinc-200 text-zinc-950'
                      : 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-200">
            ↓ Speed ({isCurve14 ? '0..250' : '0..220'} km/h)
          </span>
          <span className="rounded bg-zinc-800/80 px-1.5 py-0.5 text-zinc-200">
            → {xUnitLabel}
          </span>
          {modeGainValue !== 128 && (
            <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] text-amber-300">
              ECU Gain: ×{(modeGainValue / 128).toFixed(2)}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="text-zinc-500">Selected band ({selectedSpeed} km/h):</span>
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

      {/* Paint toolbar strip */}
      {tool !== 'numbers' && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950/70 px-2.5 py-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-medium text-amber-300">
              {tool === 'sculpt'
                ? 'Drag cell ↕ (Shift = fine ×0.1 · 1 stroke = 1 Undo)'
                : tool === 'smooth'
                  ? 'Drag over cells to blend toward neighbors'
                  : 'Drag A → B rectangle for a linear gradient'}
            </span>

            {(tool === 'sculpt' || tool === 'smooth') && (
              <div className="flex items-center gap-1" role="group" aria-label="Brush feather radius">
                <span className="text-zinc-500">Feather:</span>
                {[0, 1, 2].map((rad) => (
                  <button
                    key={rad}
                    type="button"
                    aria-pressed={feather === rad}
                    onClick={() => setFeather(rad)}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      feather === rad
                        ? 'border-amber-500/70 bg-amber-500/20 text-amber-300'
                        : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {rad === 0 ? '1×1' : `r=${rad}`}
                  </button>
                ))}
              </div>
            )}

            {tool === 'smooth' && (
              <>
                <div className="flex items-center gap-1.5">
                  <span className="text-zinc-500">Strength:</span>
                  <input
                    aria-label="Smooth brush strength"
                    type="range"
                    min={0.1}
                    max={0.95}
                    step={0.05}
                    value={strength}
                    onChange={(e) => setStrength(Number(e.target.value))}
                    className="w-20 accent-amber-400"
                  />
                  <span className="w-8 font-mono text-zinc-300">{Math.round(strength * 100)}%</span>
                </div>
                <div className="flex items-center gap-1" role="group" aria-label="Smooth axis direction">
                  {(['both', 'torque', 'speed'] as SmoothDir[]).map((d) => (
                    <button
                      key={d}
                      type="button"
                      aria-pressed={smoothDir === d}
                      onClick={() => setSmoothDir(d)}
                      className={`rounded border px-1.5 py-0.5 text-[10px] capitalize ${
                        smoothDir === d
                          ? 'border-sky-500/70 bg-sky-500/20 text-sky-300'
                          : 'border-zinc-700 bg-zinc-900 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {d === 'torque' ? smoothXLabel : d}
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="flex items-center gap-1.5">
            <span className="text-zinc-500">Palette:</span>
            <div className="flex rounded border border-zinc-800 bg-zinc-900 p-0.5 text-[10px]" role="group" aria-label="Heatmap palette">
              <button
                type="button"
                aria-pressed={colorMode === 'effort'}
                onClick={() => setColorMode('effort')}
                className={`rounded px-1.5 py-0.5 ${
                  colorMode === 'effort' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400'
                }`}
                title={effortLegend}
              >
                Effort
              </button>
              <button
                type="button"
                aria-pressed={colorMode === 'delta'}
                onClick={() => setColorMode('delta')}
                className={`rounded px-1.5 py-0.5 ${
                  colorMode === 'delta' ? 'bg-emerald-500 font-semibold text-zinc-950' : 'text-zinc-400'
                }`}
                title={deltaLegend}
              >
                Δ Stock
              </button>
            </div>
          </div>
        </div>
      )}

      {tool === 'numbers' ? (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse font-mono text-[11px]">
            <thead>
              <tr className="border-b border-zinc-800 text-zinc-500">
                <th
                  className="sticky left-0 z-10 bg-zinc-900 px-2 py-1.5 text-left font-medium whitespace-nowrap"
                  title={`Rows = Vehicle speed (km/h); Columns = ${xUnitLabel} breakpoints (for selected speed row)`}
                >
                  <div>Speed ↓ \ {isCurve14 ? 'Torque →' : 'Angle →'}</div>
                  <div className="text-[9px] font-normal text-zinc-500">
                    X axis @ {selectedSpeed} km/h
                  </div>
                </th>
                {colHeaders.map((xVal, i) => (
                  <th key={`h-${i}`} className="min-w-[58px] px-1 py-1.5 text-right font-normal whitespace-nowrap">
                    <div className="text-[9px] text-zinc-500">X{i}</div>
                    {isCurve14 ? (
                      <div className="text-[10px] font-medium text-amber-300/90">
                        {(xVal / 1024).toFixed(2)} Nm
                      </div>
                    ) : (
                      <div className="text-[10px] font-medium text-sky-300/90">
                        {(xVal / 10).toFixed(1)}°
                      </div>
                    )}
                    <div className="text-[10px] text-zinc-400">{xVal}</div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {editedRows.map((row, band) => {
                const stockRow = stockRows[band] ?? row;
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
                      const baseVal = stockRow.y[pIdx] ?? val;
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
                              disabled={isCellLocked(layerId, band, pIdx)}
                              title={
                                isCurve14 && pIdx === 0
                                  ? 'Locked at 0 to prevent center pull'
                                  : !isCurve14 && band === 0
                                    ? 'Locked at 0 km/h to prevent idle shudder'
                                    : modeGainValue !== 128
                                      ? isCurve14
                                        ? `ECU X×${(modeGainValue / 128).toFixed(2)}: ${Math.round(interpPiecewiseLinear(row.x, row.y, row.x[pIdx] * (modeGainValue / 128)))} Q10`
                                        : `Effective (×${(modeGainValue / 128).toFixed(2)}): ${Math.round((val * modeGainValue) / 128)}`
                                      : undefined
                              }
                              ringClass={ringClass}
                              textClass={textClass}
                              onFocus={() => {
                                onSelectBand(band);
                                setSelCol(pIdx);
                              }}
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
      ) : (
        <div className="flex flex-col gap-2">
          <div className="overflow-x-auto">
            <div className="min-w-[680px]">
              {/* Column header strip aligned with SVG */}
              <div className="mb-1 flex items-end pl-16 font-mono text-[10px] text-zinc-500">
                {colHeaders.map((xVal, pIdx) => (
                  <div
                    key={`hc-${pIdx}`}
                    className={`flex-1 text-center ${pIdx === safeSelCol ? 'font-semibold text-sky-300' : ''}`}
                  >
                    <div className="text-[9px] opacity-75">X{pIdx}</div>
                    <div>{isCurve14 ? `${(xVal / 1024).toFixed(2)}Nm` : `${(xVal / 10).toFixed(1)}°`}</div>
                  </div>
                ))}
              </div>

              <div className="flex">
                {/* Speed labels */}
                <div className="flex w-16 shrink-0 flex-col font-mono text-[10px]">
                  {editedRows.map((row, band) => (
                    <button
                      key={`rl-${row.rowIndex}`}
                      type="button"
                      onClick={() => onSelectBand(band)}
                      style={{ height: `${cellH}px` }}
                      className={`pr-2 text-right whitespace-nowrap transition-colors ${
                        band === selectedBand
                          ? 'font-semibold text-amber-400'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {row.speedKmh} km/h
                    </button>
                  ))}
                </div>

                {/* Drawable SVG Heatmap */}
                <div ref={svgWrapRef} className="relative flex-1">
                  <svg
                    ref={svgRef}
                    viewBox={`0 0 ${svgW} ${svgH}`}
                    className="block w-full rounded-md border border-zinc-800 outline-none focus:ring-1 focus:ring-sky-400/70 select-none"
                    style={{
                      height: `${svgH}px`,
                      touchAction: tool === 'sculpt' ? 'none' : 'pan-x',
                    }}
                    preserveAspectRatio="xMidYMid meet"
                    tabIndex={0}
                    role="application"
                    aria-label={`${layerId} drawable assist heatmap — use arrow keys to move, plus or minus to nudge`}
                    onKeyDown={handleHeatmapKeyDown}
                    onPointerLeave={() => setHoverCell(null)}
                  >
                    {editedRows.map((row, band) =>
                      row.y.map((val, pIdx) => {
                        const baseVal = stockRows[band]?.y[pIdx] ?? val;
                        const delta = val - baseVal;
                        const locked = isCellLocked(layerId, band, pIdx);
                        const previewVal = rampPreviewMap.get(`${row.rowIndex}:${pIdx}`);
                        const displayVal = previewVal !== undefined ? previewVal : val;
                        const brushW = hoverFootprint.get(`${band}:${pIdx}`);
                        const w = effortWeight(displayVal, paletteMaxRef);
                        let fill = '#18181b';
                        let ink = '#71717a';

                        if (!locked) {
                          if (colorMode === 'effort') {
                            fill = cividisColor(w);
                            ink = effortInk(w);
                          } else {
                            const effDelta = displayVal - baseVal;
                            const relShift =
                              baseVal > 0
                                ? Math.abs(effDelta) / baseVal
                                : Math.abs(effDelta) / Math.max(1, hardMaxY * 0.25);
                            const alpha = Math.min(0.85, 0.14 + Math.min(1, relShift / 0.35) * 0.7);
                            fill =
                              effDelta === 0
                                ? '#27272a'
                                : effDelta > 0
                                  ? `rgba(16, 185, 129, ${alpha.toFixed(3)})`
                                  : `rgba(245, 158, 11, ${alpha.toFixed(3)})`;
                            ink = effDelta === 0 ? '#a1a1aa' : '#fafafa';
                          }
                        }

                        return (
                          <g key={`${band}-${pIdx}`}>
                            <rect
                              x={pIdx * cellW}
                              y={band * cellH}
                              width={cellW}
                              height={cellH}
                              fill={fill}
                              stroke="rgba(9,9,11,0.45)"
                              strokeWidth={0.75}
                              style={{
                                cursor: locked
                                  ? 'not-allowed'
                                  : tool === 'sculpt'
                                    ? 'ns-resize'
                                    : 'crosshair',
                              }}
                              onPointerEnter={() => setHoverCell({ b: band, p: pIdx })}
                              onPointerDown={(e) => handleHeatmapDown(e, band, pIdx)}
                            />
                            {brushW !== undefined && (
                              <rect
                                x={pIdx * cellW + 1}
                                y={band * cellH + 1}
                                width={cellW - 2}
                                height={cellH - 2}
                                fill="rgba(56, 189, 248, 0.18)"
                                fillOpacity={0.35 + brushW * 0.65}
                                stroke="#38bdf8"
                                strokeWidth={brushW === 1 ? 1.6 : 0.9}
                                strokeOpacity={0.4 + brushW * 0.5}
                                className="pointer-events-none"
                              />
                            )}
                            <text
                              x={pIdx * cellW + cellW / 2}
                              y={band * cellH + (showDelta && delta !== 0 && !locked && previewVal === undefined ? cellH * 0.44 : cellH * 0.54)}
                              textAnchor="middle"
                              dominantBaseline="middle"
                              fill={previewVal !== undefined ? '#fef08a' : ink}
                              className="pointer-events-none font-mono text-[11px] font-semibold"
                            >
                              {locked ? `${val} 🔒` : displayVal}
                            </text>
                            {showDelta && delta !== 0 && !locked && previewVal === undefined && (
                              <text
                                x={pIdx * cellW + cellW / 2}
                                y={band * cellH + cellH * 0.78}
                                textAnchor="middle"
                                dominantBaseline="middle"
                                fill={ink}
                                fillOpacity={0.88}
                                className="pointer-events-none font-mono text-[9px]"
                              >
                                {delta > 0 ? `+${delta}` : delta}
                              </text>
                            )}
                          </g>
                        );
                      }),
                    )}

                    {/* Crosshair guides for active speed band & column */}
                    <rect
                      x={0}
                      y={selectedBand * cellH}
                      width={svgW}
                      height={cellH}
                      fill="none"
                      stroke="#fbbf24"
                      strokeWidth={1.6}
                      strokeOpacity={0.85}
                      className="pointer-events-none"
                    />
                    <rect
                      x={safeSelCol * cellW}
                      y={0}
                      width={cellW}
                      height={svgH}
                      fill="none"
                      stroke="#38bdf8"
                      strokeWidth={1.4}
                      strokeOpacity={0.75}
                      className="pointer-events-none"
                    />
                    <rect
                      x={safeSelCol * cellW + 1}
                      y={selectedBand * cellH + 1}
                      width={cellW - 2}
                      height={cellH - 2}
                      fill="none"
                      stroke="#ffffff"
                      strokeWidth={1.8}
                      className="pointer-events-none"
                    />

                    {/* Live Ramp A->B rectangle preview */}
                    {rampBox && (
                      <rect
                        x={Math.min(rampBox.p0, rampBox.p1) * cellW + 1}
                        y={Math.min(rampBox.b0, rampBox.b1) * cellH + 1}
                        width={(Math.abs(rampBox.p1 - rampBox.p0) + 1) * cellW - 2}
                        height={(Math.abs(rampBox.b1 - rampBox.b0) + 1) * cellH - 2}
                        fill="rgba(251, 191, 36, 0.16)"
                        stroke="#fbbf24"
                        strokeWidth={2}
                        strokeDasharray="4 3"
                        className="pointer-events-none"
                      />
                    )}
                  </svg>
                </div>
              </div>
            </div>
          </div>

          {/* Compact neighbor delta readout + X-axis note (M5/M6) */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-zinc-400">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-zinc-300">
                Cell: <b className="text-amber-300">{activeVal}</b> ({selectedSpeed} km/h · X{safeSelCol})
              </span>
              {renderNeighborChip('Slower', editedRows[selectedBand - 1]?.y[safeSelCol], activeVal)}
              {renderNeighborChip('Faster', editedRows[selectedBand + 1]?.y[safeSelCol], activeVal)}
              {renderNeighborChip(lessXLabel, editedRows[selectedBand]?.y[safeSelCol - 1], activeVal)}
              {renderNeighborChip(moreXLabel, editedRows[selectedBand]?.y[safeSelCol + 1], activeVal)}
            </div>
            <div className="font-mono text-[10px] text-zinc-500">
              X axis @ {selectedSpeed} km/h · {colorMode === 'effort' ? effortLegend : deltaLegend}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
