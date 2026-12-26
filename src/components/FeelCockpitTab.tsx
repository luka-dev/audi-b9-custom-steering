import React, { useMemo, useState } from 'react';
import { Sparkles, Globe, SlidersHorizontal, ChevronDown, ChevronUp, Copy, RotateCcw } from 'lucide-react';
import type { ChassisAxisId, ModeReturnAxisId } from '../core/chassisFeel';
import {
  CUSTOM_PRESET_LIST,
  type PresetIntensity,
  type QuickRecipeId,
} from '../core/presets';

const INTENSITY_STYLES: Record<PresetIntensity, { card: string; dot: string; label: string }> = {
  mild: {
    card: 'border-emerald-500/30 border-l-2 border-l-emerald-400 hover:border-emerald-400',
    dot: 'bg-emerald-400',
    label: 'Subtle shift',
  },
  moderate: {
    card: 'border-sky-500/35 border-l-2 border-l-sky-400 hover:border-sky-400',
    dot: 'bg-sky-400',
    label: 'Moderate shift',
  },
  strong: {
    card: 'border-amber-500/35 border-l-2 border-l-amber-400 hover:border-amber-400',
    dot: 'bg-amber-400',
    label: 'Strong shift',
  },
  intense: {
    card: 'border-orange-500/40 border-l-2 border-l-orange-400 hover:border-orange-400',
    dot: 'bg-orange-400',
    label: 'Intense shift',
  },
  extreme: {
    card: 'border-rose-500/45 border-l-2 border-l-rose-500 hover:border-rose-400',
    dot: 'bg-rose-500',
    label: 'Maximum shift',
  },
};
import { SAFE_LIMITS } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type ChassisFeelState,
  type DriveSelectMode,
  type Parsed7102,
} from '../core/types';
import type { UiMode } from './HeaderBar';

interface FeelCockpitTabProps {
  uiMode: UiMode;
  activeMode: DriveSelectMode;
  scope: 'current_mode' | 'all_modes';
  activePresetId: QuickRecipeId | null;
  parsedCurrent: Parsed7102;
  parsedStock: Parsed7102;
  chassisFeel: ChassisFeelState;
  onChangeScope: (scope: 'current_mode' | 'all_modes') => void;
  onChangeParkHighway: (
    parkingPct: number,
    highwayPct: number,
    changedAxis: 'park' | 'hwy',
  ) => void;
  onChangeMasterChassis: (score: number) => void;
  onChangeChassisAxis: (axis: ChassisAxisId, score: number) => void;
  onChangeModeAxis: (axis: ModeReturnAxisId, score: number) => void;
  onChangeModeCombinedReturn: (score: number) => void;
  onCopyFromDsMode: (sourceMode: DriveSelectMode) => void;
  onResetWeightMode: () => void;
  onResetChassisGlobal: () => void;
  onResetReturnMode: () => void;
  onApplyQuickRecipe: (recipe: QuickRecipeId, scope: 'current_mode' | 'all_modes') => void;
}

export const FeelCockpitTab: React.FC<FeelCockpitTabProps> = ({
  uiMode,
  activeMode,
  scope,
  activePresetId,
  parsedCurrent,
  parsedStock,
  chassisFeel,
  onChangeScope,
  onChangeParkHighway,
  onChangeMasterChassis,
  onChangeChassisAxis,
  onChangeModeAxis,
  onChangeModeCombinedReturn,
  onCopyFromDsMode,
  onResetWeightMode,
  onResetChassisGlobal,
  onResetReturnMode,
  onApplyQuickRecipe,
}) => {
  const [showFineSimple, setShowFineSimple] = useState<boolean>(false);

  // Derive Parking strictly from band 0 and Highway strictly from bands 5..7 (zero cross-bleed)
  const { parkingPct, highwayPct } = useMemo(() => {
    const ratioForBands = (fromBand: number, toBand: number) => {
      const curVals = parsedCurrent.curve14
        .filter((r) => r.mode === activeMode && r.speedBand >= fromBand && r.speedBand <= toBand)
        .flatMap((r) => r.y.slice(2));
      const baseVals = parsedStock.curve14
        .filter((r) => r.mode === activeMode && r.speedBand >= fromBand && r.speedBand <= toBand)
        .flatMap((r) => r.y.slice(2));
      const curAvg = curVals.reduce((a, b) => a + b, 0) / Math.max(1, curVals.length);
      const baseAvg = baseVals.reduce((a, b) => a + b, 0) / Math.max(1, baseVals.length);
      return Math.round((curAvg / Math.max(1, baseAvg) - 1) * 100);
    };
    return {
      parkingPct: Math.max(
        SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[0],
        Math.min(SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[1], ratioForBands(0, 0)),
      ),
      highwayPct: Math.max(
        SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[0],
        Math.min(SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[1], ratioForBands(5, 7)),
      ),
    };
  }, [parsedCurrent, parsedStock, activeMode]);

  const activeModeReturn = chassisFeel.modeReturns[activeMode];
  const combinedReturnScore = Math.round(
    (activeModeReturn.returnStrengthScore + activeModeReturn.returnAttackScore) / 2,
  );

  const modeBadge = (
    <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-300">
      Drive Select: {DRIVE_SELECT_LABELS[activeMode]}
    </span>
  );
  const globalBadge = (
    <span className="inline-flex items-center gap-1 rounded border border-sky-500/40 bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-medium text-sky-300">
      <Globe className="h-2.5 w-2.5" />
      All Modes (Global Rack)
    </span>
  );

  const showDetailedAxes = uiMode === 'pro' || showFineSimple;

  return (
    <div className="grid grid-cols-1 gap-3 xl:grid-cols-[310px_1fr]">
      {/* Left: Sticky 1-Screen Steering Presets Sidebar */}
      <div className="xl:sticky xl:top-[64px] xl:self-start">
        <div className="flex flex-col rounded-xl border border-zinc-800 bg-zinc-900/75 p-3 xl:max-h-[calc(100vh-84px)]">
          <div className="mb-2 shrink-0 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
              <Sparkles className="h-3.5 w-3.5 text-amber-400" />
              <span>Steering Presets</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-medium uppercase tracking-wider text-zinc-400">
                Apply to
              </span>
              <div className="flex shrink-0 rounded-md border border-zinc-800 bg-zinc-950 p-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => onChangeScope('current_mode')}
                  className={`whitespace-nowrap rounded px-2 py-0.5 transition ${
                    scope === 'current_mode'
                      ? 'bg-amber-500 font-semibold text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Current DS ({DRIVE_SELECT_LABELS[activeMode]})
                </button>
                <button
                  type="button"
                  onClick={() => onChangeScope('all_modes')}
                  className={`whitespace-nowrap rounded px-2 py-0.5 transition ${
                    scope === 'all_modes'
                      ? 'bg-amber-500 font-semibold text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  All DS
                </button>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {([0, 1, 2] as DriveSelectMode[])
                .filter((m) => m !== activeMode)
                .map((srcMode) => (
                  <button
                    key={srcMode}
                    type="button"
                    onClick={() => onCopyFromDsMode(srcMode)}
                    title={`Copy full Drive Select calibration (maps, gains & return) from ${DRIVE_SELECT_LABELS[srcMode]} into ${DRIVE_SELECT_LABELS[activeMode]}`}
                    className="inline-flex items-center justify-center gap-1 whitespace-nowrap rounded-md border border-zinc-700/80 bg-zinc-950/90 px-2 py-1 text-[10px] font-medium text-zinc-300 transition hover:border-amber-500/60 hover:text-amber-200"
                  >
                    <Copy className="h-2.5 w-2.5 shrink-0 text-amber-400" />
                    <span>Copy from {DRIVE_SELECT_LABELS[srcMode]}</span>
                  </button>
                ))}
            </div>
          </div>

          <div className="space-y-1.5 xl:min-h-0 xl:flex-1 xl:overflow-y-auto xl:pr-1">
            <button
              type="button"
              onClick={() => onApplyQuickRecipe('as_4_5_stock', scope)}
              className={`w-full rounded-lg border border-l-2 border-l-emerald-400 px-2 py-1.5 text-left transition ${
                activePresetId === 'as_4_5_stock'
                  ? 'border-emerald-400 bg-emerald-500/15 text-emerald-100 ring-1 ring-emerald-400/50'
                  : 'border-emerald-500/30 bg-zinc-950/75 text-zinc-100 hover:border-emerald-400'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                <span>Audi A4 / S4 / A5 / S5 Stock</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded bg-zinc-800 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-zinc-400">
                    OEM
                  </span>
                  <span className="h-2 w-2 rounded-full bg-emerald-400" />
                </div>
              </div>
              <div className="mt-0.5 truncate text-[10px] text-zinc-400">
                Neutral OEM B9 Sedan/Avant/Coupé/Sportback
              </div>
            </button>

            <button
              type="button"
              onClick={() => onApplyQuickRecipe('rs_stock', scope)}
              className={`w-full rounded-lg border border-l-2 border-l-amber-400 px-2 py-1.5 text-left transition ${
                activePresetId === 'rs_stock'
                  ? 'border-amber-400 bg-amber-500/15 text-amber-100 ring-1 ring-amber-400/60'
                  : 'border-amber-500/35 bg-amber-500/10 text-amber-100 hover:border-amber-400'
              }`}
            >
              <div className="flex items-center justify-between gap-2 text-[11px] font-medium">
                <span>Audi RS4 / RS5 Stock</span>
                <div className="flex shrink-0 items-center gap-1.5">
                  <span className="rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-wide text-amber-300">
                    OEM
                  </span>
                  <span className="h-2 w-2 rounded-full bg-amber-400" />
                </div>
              </div>
              <div className="mt-0.5 truncate text-[10px] text-amber-300/75">
                Factory RS load, halved damping &amp; rapid return
              </div>
            </button>

            <div className="my-1 border-t border-zinc-800/80" />

            {CUSTOM_PRESET_LIST.map((r) => {
              const st = INTENSITY_STYLES[r.intensity];
              const isSelected = activePresetId === r.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  title={`${st.label} — ${r.desc}`}
                  onClick={() => onApplyQuickRecipe(r.id, r.id === 'split_ds' ? 'all_modes' : scope)}
                  className={`w-full rounded-lg border bg-zinc-950/75 px-2 py-1.5 text-left transition-colors ${
                    isSelected ? 'ring-1 ring-amber-400/80 bg-zinc-900 ' : ''
                  }${st.card}`}
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-medium text-zinc-100">
                    <span>
                      {r.name}
                      {r.id === 'split_ds' && scope === 'current_mode' ? ' · All DS' : ''}
                    </span>
                    <span className={`h-2 w-2 shrink-0 rounded-full ${st.dot}`} aria-label={st.label} />
                  </div>
                  <div className={`mt-0.5 text-[10px] leading-snug text-zinc-500 ${isSelected ? '' : 'line-clamp-1'}`}>
                    {r.desc}
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Center: Simple (4 Human Sliders) or Pro (Full Fine Axes) */}
      <div className="flex flex-col gap-3">
        {/* Card 1: Steering Weight (Parking & Highway) */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/75 p-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-100">
              <SlidersHorizontal className="h-3.5 w-3.5 text-amber-400" />
              {uiMode === 'pro'
                ? '1. Assist Weight (Parking & Highway · curve14)'
                : '1. Steering Weight (Parking & Highway)'}
            </div>
            <div className="flex items-center gap-1.5">
              {modeBadge}
              <button
                type="button"
                onClick={onResetWeightMode}
                title={`Reset ${DRIVE_SELECT_LABELS[activeMode]} weight (curve14) to stock`}
                className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>Stock</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-zinc-200">Parking Effort (0–15 km/h)</span>
                <span className="font-mono font-semibold text-emerald-300">
                  {parkingPct > 0 ? `+${parkingPct}%` : `${parkingPct}%`}
                </span>
              </div>
              <input
                aria-label="Parking effort"
                type="range"
                min={SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[0]}
                max={SAFE_LIMITS.parkingHighwaySliders.parkingPctRange[1]}
                step={1}
                value={parkingPct}
                onChange={(e) => onChangeParkHighway(Number(e.target.value), highwayPct, 'park')}
                className="w-full accent-emerald-400"
              />
              <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
                <span>-25% firmer</span>
                <span>{uiMode === 'pro' ? 'ASIL limit ≤ 7.5 Nm' : 'Stock 0%'}</span>
                <span>+25% one-finger</span>
              </div>
            </div>

            <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5">
              <div className="mb-1 flex items-center justify-between text-xs">
                <span className="text-zinc-200">Highway Weight (70+ km/h)</span>
                <span className="font-mono font-semibold text-amber-300">
                  {highwayPct > 0 ? `+${highwayPct}%` : `${highwayPct}%`}
                </span>
              </div>
              <input
                aria-label="Highway weight"
                type="range"
                min={SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[0]}
                max={SAFE_LIMITS.parkingHighwaySliders.highwayPctRange[1]}
                step={1}
                value={highwayPct}
                onChange={(e) => onChangeParkHighway(parkingPct, Number(e.target.value), 'hwy')}
                className="w-full accent-amber-400"
              />
              <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
                <span>-35% heavy sport</span>
                <span>Stock 0%</span>
                <span>+20% lighter</span>
              </div>
            </div>
          </div>
        </div>

        {/* Card 2: Road Feel & Bump Comfort */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/75 p-3.5">
          <div className="mb-2 flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-100">
              {uiMode === 'pro'
                ? '2. Road Texture, Bump Isolation & Damping (LPF · T3 · T4)'
                : '2. Road Feel & Pothole Isolation'}
            </div>
            <div className="flex items-center gap-1.5">
              {globalBadge}
              <button
                type="button"
                onClick={onResetChassisGlobal}
                title="Reset global road filter & damping levers to stock"
                className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>Stock</span>
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5">
            <div className="mb-1 flex items-center justify-between text-xs">
              <span className="text-sky-300">Rolls-Royce Silk</span>
              <span className="font-mono font-semibold text-zinc-100">
                {chassisFeel.masterScore === 0
                  ? 'Balanced Stock (0)'
                  : chassisFeel.masterScore < 0
                    ? `Cruiser (${chassisFeel.masterScore})`
                    : `Track (+${chassisFeel.masterScore})`}
              </span>
              <span className="text-rose-300">Track Raw Road</span>
            </div>
            <input
              aria-label="Road feel and bump isolation"
              type="range"
              min={-100}
              max={100}
              step={5}
              value={chassisFeel.masterScore}
              onChange={(e) => onChangeMasterChassis(Number(e.target.value))}
              className="w-full accent-sky-400"
            />
            <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
              <span>Absorbs expansion joints &amp; road buzz</span>
              <span>Unfiltered pavement &amp; tire scrub</span>
            </div>
          </div>

          {showDetailedAxes && (
            <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {[
                {
                  id: 'roadFilter' as ChassisAxisId,
                  label:
                    uiMode === 'pro'
                      ? 'Bump Smoothing Filter (LPF 0x0264)'
                      : 'Bump Smoothing Filter',
                  val: chassisFeel.roadFilterScore,
                  info: `α=${(chassisFeel.lpfMovingQ8 / 256).toFixed(2)} (safe 0.28..0.88)`,
                  left: 'Silky',
                  right: 'Raw texture',
                },
                {
                  id: 'speedDamping' as ChassisAxisId,
                  label:
                    uiMode === 'pro'
                      ? 'Highway Speed Damping (T3 0x0B08)'
                      : 'Hydraulic Damping Weight',
                  val: chassisFeel.speedDampingScore,
                  info: `${Math.round((chassisFeel.speedDampingMidQ10 / 1024) * 100)}% @ 140 km/h`,
                  left: 'Thick fluid',
                  right: 'Raw tire scrub',
                },
                {
                  id: 'rateDamping' as ChassisAxisId,
                  label:
                    uiMode === 'pro' ? 'Quick-Input Damping (T4 0x0B1C)' : 'Sudden Jerk Damping',
                  val: chassisFeel.rateDampingScore,
                  info: `${Math.round((chassisFeel.rateDampingMidQ10 / 1024) * 100)}%`,
                  left: 'Calm center',
                  right: 'Sharp turn-in (RS5+)',
                },
                {
                  id: 'activeReturn' as ChassisAxisId,
                  label:
                    uiMode === 'pro' ? 'Base Self-Centering Speed Map (R2)' : 'High-Speed Self-Centering',
                  val: chassisFeel.activeReturnScore,
                  info: `${Math.round((chassisFeel.activeReturnLowQ10 / 1024) * 100)}%`,
                  left: 'Strong assist',
                  right: 'Natural caster',
                },
              ].map((ax) => (
                <div
                  key={ax.id}
                  className="rounded-lg border border-zinc-800/80 bg-zinc-950/60 p-2 text-[11px]"
                >
                  <div className="flex items-center justify-between text-zinc-300">
                    <span className="truncate">{ax.label}</span>
                    <span className="ml-1 shrink-0 font-mono text-[10px] text-zinc-400">
                      {ax.info}
                    </span>
                  </div>
                  <input
                    aria-label={ax.label}
                    type="range"
                    min={-100}
                    max={100}
                    step={5}
                    value={ax.val}
                    onChange={(e) => onChangeChassisAxis(ax.id, Number(e.target.value))}
                    className="mt-1 h-1.5 w-full accent-sky-400"
                  />
                  <div className="flex justify-between text-[9px] text-zinc-500">
                    <span>{ax.left}</span>
                    <span>{ax.right}</span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Card 3: Return to Center (Per Drive Select Mode) */}
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/75 p-3.5">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <div className="text-xs font-semibold text-zinc-100">
              {uiMode === 'pro'
                ? '3. Drive Select Return to Center (0x01E2 / 0x01E8)'
                : '3. Steering Return to Center'}
            </div>
            <div className="flex items-center gap-1.5">
              {modeBadge}
              <button
                type="button"
                onClick={onResetReturnMode}
                title={`Reset ${DRIVE_SELECT_LABELS[activeMode]} return-to-center to stock`}
                className="inline-flex items-center gap-1 rounded border border-zinc-700/80 bg-zinc-950 px-1.5 py-0.5 text-[10px] text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
              >
                <RotateCcw className="h-2.5 w-2.5" />
                <span>Stock</span>
              </button>
            </div>
          </div>

          {!showDetailedAxes ? (
            <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5 text-xs">
              <div className="mb-1 flex items-center justify-between">
                <span className="text-sky-300">Limo Auto-Center (-100)</span>
                <span className="font-mono font-semibold text-zinc-100">
                  {combinedReturnScore === 0
                    ? 'OEM Balanced (0)'
                    : combinedReturnScore < 0
                      ? `Cruiser (${combinedReturnScore})`
                      : `Natural Caster (+${combinedReturnScore})`}
                </span>
                <span className="text-rose-300">Natural Tire Caster (+100)</span>
              </div>
              <input
                aria-label="Steering return to center"
                type="range"
                min={-100}
                max={100}
                step={5}
                value={combinedReturnScore}
                onChange={(e) => onChangeModeCombinedReturn(Number(e.target.value))}
                className="w-full accent-amber-400"
              />
              <div className="mt-1 flex justify-between text-[10px] text-zinc-500">
                <span>Motor smoothly centers wheel after turns</span>
                <span>Tires communicate front-end grip directly</span>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5 text-[11px]">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-zinc-200">
                    {uiMode === 'pro' ? 'Return Strength (0x01E8)' : 'Return Strength'}
                  </span>
                  <span className="font-mono text-sky-300">
                    gain={activeModeReturn.returnStrengthGain} (safe 34..90)
                  </span>
                </div>
                <input
                  aria-label="Return strength"
                  type="range"
                  min={-100}
                  max={100}
                  step={5}
                  value={activeModeReturn.returnStrengthScore}
                  onChange={(e) => onChangeModeAxis('returnStrength', Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
                <div className="mt-1 flex justify-between text-[9px] text-zinc-500">
                  <span>Limousine (pulls straight)</span>
                  <span>Sport (natural caster)</span>
                </div>
              </div>

              <div className="rounded-lg border border-zinc-800 bg-zinc-950/75 p-2.5 text-[11px]">
                <div className="mb-1 flex items-center justify-between">
                  <span className="text-zinc-200">
                    {uiMode === 'pro' ? 'Return Snap Speed (0x01E2)' : 'Return Speed'}
                  </span>
                  <span className="font-mono text-rose-300">
                    slew={activeModeReturn.returnAttackGain} (safe 90..400)
                  </span>
                </div>
                <input
                  aria-label="Return snap speed"
                  type="range"
                  min={-100}
                  max={100}
                  step={5}
                  value={activeModeReturn.returnAttackScore}
                  onChange={(e) => onChangeModeAxis('returnAttack', Number(e.target.value))}
                  className="w-full accent-rose-400"
                />
                <div className="mt-1 flex justify-between text-[9px] text-zinc-500">
                  <span>Slow &amp; creamy (Rolls)</span>
                  <span>Fast snap (RS5 / Track)</span>
                </div>
              </div>
            </div>
          )}

          {uiMode === 'simple' && (
            <button
              type="button"
              onClick={() => setShowFineSimple((v) => !v)}
              className="mt-2.5 inline-flex items-center gap-1 text-[11px] text-zinc-400 hover:text-zinc-200"
            >
              {showFineSimple ? (
                <>
                  <ChevronUp className="h-3.5 w-3.5" /> Hide individual fine sliders
                </>
              ) : (
                <>
                  <ChevronDown className="h-3.5 w-3.5" /> Fine-tune individual chassis &amp; return axes (6)
                </>
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
