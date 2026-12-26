import React, { useEffect, useMemo, useState } from 'react';
import { Copy, Sliders, Sparkles } from 'lucide-react';
import { B9_8W0909144_PROFILE } from '../core/catalog/b9_8w0909144';
import {
  getOemReferenceParsed,
  OEM_REFERENCE_LIST,
  type OemReferenceId,
} from '../core/oemReferences';
import { SAFE_LIMITS } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type CurveLayerId,
  type CurveRow,
  type DriveSelectMode,
  type Parsed7102,
} from '../core/types';
import { CurveChart } from './CurveChart';
import { FixedCompareMatrix } from './FixedCompareMatrix';
import { MatrixEditor } from './MatrixEditor';

interface MapsEditorTabProps {
  activeLayer: CurveLayerId;
  activeMode: DriveSelectMode;
  selectedBand: number;
  showDelta: boolean;
  modeGainValue: number;
  parsedCurrent: Parsed7102;
  compareRefId: OemReferenceId;
  modeEditedRows: CurveRow[];
  modeStockRows: CurveRow[];
  onChangeLayer: (layer: CurveLayerId) => void;
  onSelectBand: (band: number) => void;
  onToggleDelta: (show: boolean) => void;
  onCellChange: (rowIdx: number, pointIdx: number, val: number) => void;
  onCellsBatchChange: (
    edits: { rowIndex: number; pointIndex: number; value: number }[],
    coalesceKey?: string,
  ) => void;
  onStrokeEnd?: () => void;
  onCancelStroke?: (strokeKey: string) => void;
  onScaleBand: (band: number, factor: number) => void;
  onResetBand: (band: number) => void;
  onApplyPresetScale: (factor: number, scope: 'current_mode' | 'all_modes') => void;
  onApplyProgressiveCurve: (factors: number[], scope: 'current_mode' | 'all_modes') => void;
  onChangeModeGain: (gain: number) => void;
  onCopyCurrentModeToOther: (targetMode: DriveSelectMode) => void;
}

export const MapsEditorTab: React.FC<MapsEditorTabProps> = ({
  activeLayer,
  activeMode,
  selectedBand,
  showDelta,
  modeGainValue,
  parsedCurrent,
  compareRefId,
  modeEditedRows,
  modeStockRows,
  onChangeLayer,
  onSelectBand,
  onToggleDelta,
  onCellChange,
  onCellsBatchChange,
  onStrokeEnd,
  onCancelStroke,
  onScaleBand,
  onResetBand,
  onApplyPresetScale,
  onApplyProgressiveCurve,
  onChangeModeGain,
  onCopyCurrentModeToOther,
}) => {
  const [scalePct, setScalePct] = useState<number>(-10);
  const [scope, setScope] = useState<'current_mode' | 'all_modes'>('current_mode');
  const [tableView, setTableView] = useState<'native' | 'fixed'>('native');
  const [gainDraft, setGainDraft] = useState<string>(String(modeGainValue));

  useEffect(() => {
    setGainDraft(String(modeGainValue));
  }, [modeGainValue, activeLayer, activeMode]);

  const commitGainDraft = () => {
    const v = parseInt(gainDraft, 10);
    if (Number.isNaN(v)) {
      setGainDraft(String(modeGainValue));
      return;
    }
    const clamped = Math.max(
      SAFE_LIMITS.modeGain.hardRange[0],
      Math.min(SAFE_LIMITS.modeGain.hardRange[1], v),
    );
    setGainDraft(String(clamped));
    if (clamped !== modeGainValue) {
      onChangeModeGain(clamped);
    }
  };

  const layerSpec = B9_8W0909144_PROFILE.layers[activeLayer];
  const editedChartRow = modeEditedRows[selectedBand] ?? modeEditedRows[0];
  const stockChartRow = modeStockRows[selectedBand] ?? modeStockRows[0];

  const refMeta = useMemo(
    () => OEM_REFERENCE_LIST.find((r) => r.id === compareRefId) ?? OEM_REFERENCE_LIST[0],
    [compareRefId],
  );
  const refParsed = useMemo(() => getOemReferenceParsed(compareRefId), [compareRefId]);
  const refChartRow = useMemo(() => {
    if (compareRefId === 'a5_0853') return stockChartRow;
    const rows = (activeLayer === 'curve14' ? refParsed.curve14 : refParsed.curve10).filter(
      (r) => r.mode === activeMode,
    );
    return rows.reduce(
      (best, r) =>
        Math.abs(r.speedKmh - editedChartRow.speedKmh) <
        Math.abs(best.speedKmh - editedChartRow.speedKmh)
          ? r
          : best,
      rows[0],
    );
  }, [compareRefId, stockChartRow, refParsed, activeLayer, activeMode, editedChartRow.speedKmh]);
  const refModeGain = refParsed.modeGains[activeLayer][activeMode];

  const gainOutOfGreen =
    modeGainValue < SAFE_LIMITS.modeGain.recommendedRange[0] ||
    modeGainValue > SAFE_LIMITS.modeGain.recommendedRange[1];

  return (
    <div className="flex flex-col gap-3">
      {/* Compact Layer + Scale + Mode Gain Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/75 p-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {(['curve14', 'curve10'] as CurveLayerId[]).map((layerId) => {
            const spec = B9_8W0909144_PROFILE.layers[layerId];
            const active = activeLayer === layerId;
            return (
              <button
                key={layerId}
                type="button"
                onClick={() => onChangeLayer(layerId)}
                className={`rounded-lg border px-2.5 py-1 text-left text-xs transition-colors ${
                  active
                    ? 'border-amber-500/60 bg-amber-500/15 text-amber-300'
                    : 'border-zinc-800 bg-zinc-950/60 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span className="font-semibold">{spec.name}</span>
                <span className="ml-1.5 text-[10px] opacity-75">
                  {layerId === 'curve14'
                    ? '(park to highway effort)'
                    : '(micro-angle & turn-in speed)'}
                </span>
              </button>
            );
          })}
        </div>

        {/* Batch Scale Strip */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Sliders className="h-3.5 w-3.5 text-amber-400" />
          <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setScope('current_mode')}
              className={`rounded px-1.5 py-0.5 ${
                scope === 'current_mode' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400'
              }`}
            >
              {DRIVE_SELECT_LABELS[activeMode]}
            </button>
            <button
              type="button"
              onClick={() => setScope('all_modes')}
              className={`rounded px-1.5 py-0.5 ${
                scope === 'all_modes' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400'
              }`}
            >
              All 3 DS
            </button>
          </div>
          <input
            type="range"
            min={-30}
            max={25}
            step={1}
            value={scalePct}
            onChange={(e) => setScalePct(Number(e.target.value))}
            className="w-24 accent-amber-400"
          />
          <span className="w-10 font-mono text-amber-300">
            {scalePct > 0 ? `+${scalePct}%` : `${scalePct}%`}
          </span>
          <button
            type="button"
            onClick={() => onApplyPresetScale(1 + scalePct / 100, scope)}
            className="rounded bg-amber-500 px-2 py-1 text-[11px] font-semibold text-zinc-950 hover:bg-amber-400"
          >
            Scale
          </button>
        </div>

        {/* Mode Gain + Copy + Delta */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1">
            <span className="text-zinc-500">Multiplier:</span>
            <input
              aria-label="Drive Select mode multiplier"
              type="number"
              min={SAFE_LIMITS.modeGain.hardRange[0]}
              max={SAFE_LIMITS.modeGain.hardRange[1]}
              value={gainDraft}
              onChange={(e) => setGainDraft(e.target.value)}
              onBlur={commitGainDraft}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  commitGainDraft();
                  e.currentTarget.blur();
                }
              }}
              className={`w-12 bg-transparent font-mono outline-none ${
                gainOutOfGreen ? 'text-amber-300' : 'text-emerald-300'
              }`}
              title={`Safe green range ${SAFE_LIMITS.modeGain.recommendedRange[0]}..${SAFE_LIMITS.modeGain.recommendedRange[1]} (clamped ${SAFE_LIMITS.modeGain.hardRange[0]}..${SAFE_LIMITS.modeGain.hardRange[1]})`}
            />
            <span className="font-mono text-zinc-500">({(modeGainValue / 128).toFixed(2)}×)</span>
          </div>

          <div className="flex items-center gap-1">
            <Copy className="h-3 w-3 text-zinc-500" />
            {([0, 1, 2] as DriveSelectMode[])
              .filter((m) => m !== activeMode)
              .map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onCopyCurrentModeToOther(m)}
                  className="rounded border border-zinc-700 bg-zinc-800 px-1.5 py-0.5 text-[10px] text-zinc-200 hover:border-amber-500/60"
                >
                  → {DRIVE_SELECT_LABELS[m]}
                </button>
              ))}
          </div>

          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-2 py-1 text-zinc-300">
            <input
              type="checkbox"
              checked={showDelta}
              onChange={(e) => onToggleDelta(e.target.checked)}
              className="accent-amber-400"
            />
            Δ vs Stock
          </label>
        </div>
      </div>

      {/* Layer-Specific Presets & OEM Donors Bar inside Pro Mode */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex items-center gap-1 font-semibold text-zinc-300">
            <Sparkles className="h-3 w-3 text-amber-400" />
            {activeLayer === 'curve14' ? 'Weight Presets' : 'Fluidity Presets'} (
            {scope === 'all_modes' ? 'All 3 DS' : DRIVE_SELECT_LABELS[activeMode]}):
          </span>
          <button
            type="button"
            onClick={() => onApplyProgressiveCurve([1.0, 0.96, 0.92, 0.88, 0.84, 0.8, 0.78, 0.76], scope)}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-200 hover:border-amber-500/60"
          >
            Progressive Heavy (-4%→-24%)
          </button>
          <button
            type="button"
            onClick={() => onApplyProgressiveCurve([1.0, 0.95, 0.91, 0.88, 0.85, 0.82, 0.82, 0.82], scope)}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-200 hover:border-amber-500/60"
          >
            Hydraulic (-5%..-18%)
          </button>
          <button
            type="button"
            onClick={() => onApplyPresetScale(0.9, scope)}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-200 hover:border-amber-500/60"
          >
            Sport (-10%)
          </button>
          <button
            type="button"
            onClick={() => onApplyPresetScale(1.1, scope)}
            className="rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-zinc-200 hover:border-emerald-500/60"
          >
            Featherlight (+10%)
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex rounded border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
            <button
              type="button"
              onClick={() => setTableView('native')}
              className={`rounded px-2 py-0.5 ${
                tableView === 'native' ? 'bg-amber-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Native Edit (1:1)
            </button>
            <button
              type="button"
              onClick={() => setTableView('fixed')}
              className={`rounded px-2 py-0.5 ${
                tableView === 'fixed' ? 'bg-sky-500 font-semibold text-zinc-950' : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Fixed Compare (km/h×X)
            </button>
          </div>
        </div>
      </div>

      <CurveChart
        editedRow={editedChartRow}
        stockRow={refChartRow}
        refLabel={
          refChartRow.speedKmh !== editedChartRow.speedKmh
            ? `${refMeta.shortLabel} (${refChartRow.speedKmh} km/h)`
            : refMeta.shortLabel
        }
        editedModeGain={modeGainValue}
        stockModeGain={refModeGain}
        maxRecommendedY={layerSpec.maxRecommendedY}
        layerLabel={
          activeLayer === 'curve14'
            ? 'Main Steering Weight (curve14)'
            : 'Active Return Rate (curve10)'
        }
        modeLabel={DRIVE_SELECT_LABELS[activeMode]}
        layerId={activeLayer}
      />

      {tableView === 'native' ? (
        <MatrixEditor
          layerId={activeLayer}
          modeGainValue={modeGainValue}
          editedRows={modeEditedRows}
          stockRows={modeStockRows}
          selectedBand={selectedBand}
          showDelta={showDelta}
          hardMaxY={layerSpec.hardMaxY}
          onSelectBand={onSelectBand}
          onCellChange={onCellChange}
          onCellsBatchChange={onCellsBatchChange}
          onStrokeEnd={onStrokeEnd}
          onCancelStroke={onCancelStroke}
          onScaleBand={onScaleBand}
          onResetBand={onResetBand}
        />
      ) : (
        <FixedCompareMatrix
          layerId={activeLayer}
          activeMode={activeMode}
          parsedCurrent={parsedCurrent}
          compareRefId={compareRefId}
          selectedBand={selectedBand}
          showDelta={showDelta}
          onSelectBand={onSelectBand}
        />
      )}
    </div>
  );
};
