import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Activity,
} from 'lucide-react';
import type { PresetsByMode, SlotPresetTag } from '../App';
import type { DetailedSafetyReport } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type BlockDiffSummary,
  type ChassisFeelState,
  type DriveSelectMode,
  type ExportFormat,
  type OdisChassisTarget,
} from '../core/types';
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

function deriveAutoExportTag(presets: PresetsByMode): string {
  const [c, a, d] = presets;
  if (c === 'split_ds' || (c === 'rolls_royce' && d === 'rs_pp')) {
    return 'rolls_barge_track';
  }
  if (c === a && a === d) {
    return c;
  }
  const shortFileTag = (t: SlotPresetTag) =>
    t === 'as_4_5_stock' ? 'as' : t === 'rs_stock' ? 'rs' : t.replace(/_light|_sport|_classic|_royce|_comfort|_quick|_grip/g, '');
  return `c_${shortFileTag(c)}_a_${shortFileTag(a)}_d_${shortFileTag(d)}`;
}

interface ExportDockProps {
  uiMode: UiMode;
  activeMode: DriveSelectMode;
  presetsByMode: PresetsByMode;
  modeReports: [DetailedSafetyReport, DetailedSafetyReport, DetailedSafetyReport];
  chassisFeel: ChassisFeelState;
  safetyReport: DetailedSafetyReport;
  diff: BlockDiffSummary;
  modifiedModes: [boolean, boolean, boolean];
  chassisTarget: OdisChassisTarget | null;
  onChangeChassisTarget: (target: OdisChassisTarget) => void;
  onSelectMode: (mode: DriveSelectMode) => void;
  onExport: (format: ExportFormat, customTag: string, allowUnsafe?: boolean) => void;
}

export const ExportDock: React.FC<ExportDockProps> = ({
  uiMode,
  activeMode,
  presetsByMode,
  modeReports,
  chassisFeel,
  safetyReport,
  diff,
  modifiedModes,
  chassisTarget,
  onChangeChassisTarget,
  onSelectMode,
  onExport,
}) => {
  const autoTag = useMemo(() => deriveAutoExportTag(presetsByMode), [presetsByMode]);
  const [manualTag, setManualTag] = useState<string | null>(null);
  const [confirmUnsafe, setConfirmUnsafe] = useState<boolean>(false);
  const { cockpitMetrics: m, overall, violations } = safetyReport;
  const isDanger = overall.severity === 'danger';
  const effectiveTag = manualTag ?? autoTag;

  useEffect(() => {
    if (!isDanger) setConfirmUnsafe(false);
  }, [isDanger]);

  const meterRows = [
    { label: 'Parking Ease', val: m.parkingEasePct, color: 'bg-emerald-400' },
    { label: 'Highway Weight', val: m.highwayWeightPct, color: 'bg-amber-400' },
    { label: 'Road Feedback', val: m.roadFeedbackPct, color: 'bg-rose-400' },
    { label: 'Auto-Centering', val: m.autoCenteringPct, color: 'bg-sky-400' },
  ];

  // Human-readable plain English change summary derived strictly from diff vs selected OEM baseline
  const plainChanges: string[] = [];
  const changedDsNames = ([0, 1, 2] as DriveSelectMode[])
    .filter((idx) => modifiedModes[idx])
    .map((idx) => DRIVE_SELECT_LABELS[idx]);
  if (changedDsNames.length > 0) {
    plainChanges.push(`Customized Drive Select: ${changedDsNames.join(', ')}`);
  }
  if (diff.chassisChangedBytes > 0) {
    if (chassisFeel.masterScore <= -20) {
      plainChanges.push('Chassis feel: softer potholes & smoother damping (Cruiser bias)');
    } else if (chassisFeel.masterScore >= 20) {
      plainChanges.push('Chassis feel: sharper road texture & raw tire feedback (Sport bias)');
    } else {
      plainChanges.push(`Rack damping & centering tables tuned (${diff.chassisChangedBytes}B)`);
    }
  }

  const effectivePeakNm = Math.max(...safetyReport.bandEditedPeakNm);

  return (
    <aside className="flex flex-col gap-3 lg:sticky lg:top-[64px] lg:self-start">
      {/* Live Steering Feel Radar Card (All 3 DS Contours + Stock Reference) */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Activity className="h-3.5 w-3.5 text-amber-400" />
            Preview ({DRIVE_SELECT_LABELS[activeMode]})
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

        <div className="mb-2 flex items-center gap-2 rounded-lg border border-zinc-800/80 bg-zinc-950/70 p-2">
          {/* Multi-contour SVG Radar: Stock baseline + Comfort/Auto/Dynamic outlines + Active fill */}
          <div className="relative flex h-24 w-[112px] shrink-0 items-center justify-center">
            {(() => {
              const cx = 62;
              const cy = 49;
              const rMax = 28;
              const toPoints = (metrics: {
                parkingEasePct: number;
                highwayWeightPct: number;
                roadFeedbackPct: number;
                autoCenteringPct: number;
              }) => [
                [cx, cy - (metrics.parkingEasePct / 100) * rMax],
                [cx + (metrics.highwayWeightPct / 100) * rMax, cy],
                [cx, cy + (metrics.roadFeedbackPct / 100) * rMax],
                [cx - (metrics.autoCenteringPct / 100) * rMax, cy],
              ];
              const toPoly = (pts: number[][]) =>
                pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
              const stockPoly = toPoly(
                toPoints({
                  parkingEasePct: 62,
                  highwayWeightPct: 52,
                  roadFeedbackPct: 50,
                  autoCenteringPct: 55,
                }),
              );
              const inactiveStrokes = ['#34d399', '#38bdf8', '#fb7185'] as const;
              const activePts = toPoints(m);
              return (
                <svg viewBox="0 0 124 98" className="h-24 w-[112px] select-none">
                  {[0.33, 0.66, 1].map((s) => (
                    <polygon
                      key={s}
                      points={`${cx},${cy - rMax * s} ${cx + rMax * s},${cy} ${cx},${cy + rMax * s} ${cx - rMax * s},${cy}`}
                      fill="none"
                      stroke="#27272a"
                      strokeWidth="1"
                    />
                  ))}
                  <line x1={cx} y1={cy - rMax} x2={cx} y2={cy + rMax} stroke="#27272a" strokeWidth="1" />
                  <line x1={cx - rMax} y1={cy} x2={cx + rMax} y2={cy} stroke="#27272a" strokeWidth="1" />
                  <polygon
                    points={stockPoly}
                    fill="none"
                    stroke="#52525b"
                    strokeWidth="1"
                    strokeDasharray="2 2"
                  />
                  {([0, 1, 2] as DriveSelectMode[])
                    .filter((modeIdx) => modeIdx !== activeMode)
                    .map((modeIdx) => (
                      <polygon
                        key={modeIdx}
                        points={toPoly(toPoints(modeReports[modeIdx].cockpitMetrics))}
                        fill="none"
                        stroke={inactiveStrokes[modeIdx]}
                        strokeOpacity="0.45"
                        strokeWidth="1.1"
                        strokeDasharray="3 2"
                      />
                    ))}
                  <polygon
                    points={toPoly(activePts)}
                    fill="rgba(56, 189, 248, 0.24)"
                    stroke="#38bdf8"
                    strokeWidth="1.75"
                  />
                  {activePts.map(([x, y], idx) => (
                    <circle key={idx} cx={x} cy={y} r="2.2" fill="#f59e0b" />
                  ))}
                  <text x={cx} y={11} textAnchor="middle" className="fill-zinc-400 text-[8px]">
                    Park
                  </text>
                  <text x={94} y={cy + 3} textAnchor="start" className="fill-zinc-400 text-[8px]">
                    Hwy
                  </text>
                  <text x={cx} y={91} textAnchor="middle" className="fill-zinc-400 text-[8px]">
                    Road
                  </text>
                  <text x={30} y={cy + 3} textAnchor="end" className="fill-zinc-400 text-[8px]">
                    Return
                  </text>
                </svg>
              );
            })()}
          </div>

          <div className="flex-1 space-y-1.5">
            {meterRows.map((row) => (
              <div key={row.label} className="text-[10px]">
                <div className="flex justify-between text-zinc-400">
                  <span>{row.label}</span>
                  <span className="font-mono text-zinc-200">{row.val}%</span>
                </div>
                <div className="mt-0.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className={`h-full rounded-full transition-all duration-200 ${row.color}`}
                    style={{ width: `${row.val}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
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

        {uiMode === 'pro' && (
          <div className="grid grid-cols-3 gap-1.5 rounded-lg bg-zinc-950/70 p-2 text-center font-mono text-[10px]">
            <div>
              <div className="text-zinc-500">Bump Filter α</div>
              <div className="text-zinc-200">{(chassisFeel.lpfMovingQ8 / 256).toFixed(2)}</div>
            </div>
            <div>
              <div className="text-zinc-500">Effective Peak</div>
              <div className="text-amber-300">{effectivePeakNm.toFixed(2)} Nm</div>
            </div>
            <div>
              <div className="text-zinc-500">Center Force</div>
              <div className="text-sky-300">{chassisFeel.modeReturns[activeMode].returnStrengthGain}</div>
            </div>
          </div>
        )}
      </div>

      {/* Violations Banner */}
      {violations.length > 0 && (
        <div
          className={`rounded-xl border p-2.5 text-[11px] ${
            overall.severity === 'danger'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          <div className="mb-1 flex items-center gap-1.5 font-semibold">
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            {violations[0].title}
          </div>
          <div className="text-[10px] leading-snug opacity-90">{violations[0].details}</div>
        </div>
      )}

      {/* Export + Summary Card */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
        <div className="mb-2 flex items-center justify-between text-xs">
          <span className="flex items-center gap-1.5 font-semibold text-zinc-200">
            <ShieldCheck
              className={`h-3.5 w-3.5 ${
                overall.severity === 'ok'
                  ? 'text-emerald-400'
                  : overall.severity === 'warn'
                    ? 'text-amber-400'
                    : 'text-rose-400'
              }`}
            />
            {uiMode === 'pro' ? 'Export ODIS-E Package' : 'Export ODIS-E Package'}
          </span>
          {uiMode === 'pro' && (
            <span className="font-mono text-[11px] text-zinc-400">
              {diff.totalChangedBytes} B changed
            </span>
          )}
        </div>

        {uiMode === 'pro' ? (
          <div className="mb-2.5 grid grid-cols-4 gap-1 rounded-lg bg-zinc-950/80 p-2 text-center font-mono text-[11px]">
            <div>
              <div className="text-[9px] text-zinc-500">curve14</div>
              <div className="text-amber-300">{diff.curve14ChangedCells}</div>
            </div>
            <div>
              <div className="text-[9px] text-zinc-500">curve10</div>
              <div className="text-emerald-300">{diff.curve10ChangedCells}</div>
            </div>
            <div>
              <div className="text-[9px] text-zinc-500">Chassis</div>
              <div className="text-sky-300">{diff.chassisChangedBytes}B</div>
            </div>
            <div>
              <div className="text-[9px] text-zinc-500">Gains</div>
              <div className="text-zinc-200">{diff.gainsChanged}</div>
            </div>
          </div>
        ) : (
          <div className="mb-2.5 rounded-lg border border-zinc-800/70 bg-zinc-950/70 p-2 text-[11px] text-zinc-300">
            {plainChanges.length === 0 ? (
              <span className="text-zinc-500">No changes yet — currently matches OEM stock.</span>
            ) : (
              <ul className="space-y-1">
                {plainChanges.map((item) => (
                  <li key={item} className="flex items-start gap-1.5">
                    <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {uiMode === 'pro' && diff.otherOffsets.length > 0 && (
          <div className="mb-2 flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {diff.otherOffsets.length} bytes modified outside known maps.
          </div>
        )}

        <div className="mb-2 flex items-center gap-1.5 text-xs">
          <label htmlFor="export-tag-input" className="shrink-0 text-zinc-500">
            File tag:
          </label>
          <input
            id="export-tag-input"
            type="text"
            value={effectiveTag}
            onChange={(e) => {
              const v = e.target.value;
              setManualTag(v.trim() === '' ? null : v);
            }}
            className="min-w-0 flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
          />
          {manualTag !== null && (
            <button
              type="button"
              onClick={() => setManualTag(null)}
              title="Restore automatic file tag from active preset"
              className="rounded border border-zinc-700 px-1.5 py-1 text-[10px] text-zinc-400 hover:text-zinc-200"
            >
              Auto
            </button>
          )}
        </div>

        {/* Required Hardware Target Selection (RS5 vs Non-RS5 7101) */}
        <div
          className={`mb-2.5 rounded-lg border p-2 ${
            chassisTarget === null
              ? 'border-amber-500/50 bg-amber-500/10'
              : 'border-zinc-800 bg-zinc-950/70'
          }`}
        >
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-zinc-100">
            <span>Is this car a REAL Audi RS5?</span>
            <span className="font-mono text-[10px] text-amber-400">
              {chassisTarget === null ? 'Required' : chassisTarget === 'rs5' ? '7101: 0888' : '7101: 0842'}
            </span>
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              onClick={() => onChangeChassisTarget('standard')}
              className={`rounded-md border px-2 py-1.5 text-left transition ${
                chassisTarget === 'standard'
                  ? 'border-sky-400 bg-sky-500/20 text-sky-100'
                  : 'border-zinc-700/80 bg-zinc-900/80 text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <div className="text-[11px] font-semibold">No — Non-RS5</div>
              <div className="text-[9px] text-zinc-400">A4 / S4 / A5 / S5 / RS4</div>
            </button>
            <button
              type="button"
              onClick={() => onChangeChassisTarget('rs5')}
              className={`rounded-md border px-2 py-1.5 text-left transition ${
                chassisTarget === 'rs5'
                  ? 'border-rose-400 bg-rose-500/20 text-rose-100'
                  : 'border-zinc-700/80 bg-zinc-900/80 text-zinc-300 hover:border-zinc-600'
              }`}
            >
              <div className="text-[11px] font-semibold">Yes — Real RS5</div>
              <div className="text-[9px] text-zinc-400">Genuine RS5 (F5 0888)</div>
            </button>
          </div>
          <p className="mt-1.5 text-[10px] leading-snug text-amber-200/90">
            <strong>Disclaimer:</strong> Genuine RS5 uses distinct <span className="font-mono">7101</span> rack kinematics (<span className="font-mono">0.842×</span> ratio / <span className="font-mono">1342</span>) and steering stops (<span className="font-mono">3950..4400</span>) vs A4/S4/A5/S5/RS4 (<span className="font-mono">1593</span> / <span className="font-mono">4750..5200</span>). Choosing the wrong chassis will miscalibrate steering stops.
          </p>
        </div>

        {/* Backup ECU Coding First Disclaimer */}
        <div className="mb-2.5 rounded-lg border border-rose-500/40 bg-rose-950/30 p-2 text-[10px] text-rose-100">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-rose-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Back Up Your ECU Coding First
          </div>
          <p className="leading-snug text-rose-200/85">
            Before running <span className="font-semibold">042 Flashing</span> or <span className="font-semibold">Write data set</span>, save or screenshot your current <span className="font-mono font-semibold">0044</span> Power Steering long coding (hex string) in ODIS-E / VCDS. Flashing can clear or reset coding — if lost, restore your exact original hex bytes in <span className="font-semibold">006 Coding</span>.
          </p>
        </div>

        {/* Firmware J 0411 Only Disclaimer + Direct Official Firmware Download */}
        <div className="mb-2.5 rounded-lg border border-amber-500/40 bg-amber-950/30 p-2 text-[10px] text-amber-100">
          <div className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            8W0909144J (SW 0411) Firmware Only
          </div>
          <p className="leading-snug text-amber-200/85">
            This ODIS dataset package is strictly for <span className="font-mono font-semibold">8W0909144J (0411)</span>. Earlier software (such as <span className="font-mono">8W0909144G / 0409</span>) will reject X0411 datasets — flash the official OEM firmware via ODIS-E (<em>042 Flashing</em>) first.
          </p>
          <a
            href="./FL_8W0909144J_0411.frf"
            download="FL_8W0909144J_0411.frf"
            className="mt-1.5 flex w-full items-center justify-center gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-semibold text-amber-200 transition hover:bg-amber-500/25"
          >
            <Download className="h-3 w-3 shrink-0" />
            Download Official FL_8W0909144J_0411.frf (369 KB)
          </a>
        </div>

        {isDanger && (
          <div className="mb-2.5 rounded-lg border border-rose-500/40 bg-rose-500/10 p-2 text-[11px] text-rose-200">
            <div className="font-semibold">Unsafe configuration — export locked</div>
            <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[10px] text-rose-200/90">
              <input
                type="checkbox"
                checked={confirmUnsafe}
                onChange={(e) => setConfirmUnsafe(e.target.checked)}
                className="accent-rose-500"
              />
              Override safety lock (at your own risk)
            </label>
          </div>
        )}

        <button
          type="button"
          disabled={(isDanger && !confirmUnsafe) || chassisTarget === null}
          onClick={() => onExport('odis_zip', effectiveTag, isDanger && confirmUnsafe)}
          className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
            (isDanger && !confirmUnsafe) || chassisTarget === null
              ? 'cursor-not-allowed bg-zinc-800 text-zinc-500'
              : isDanger
                ? 'bg-rose-500 text-zinc-950 hover:bg-rose-400'
                : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
          }`}
        >
          <Download className="h-3.5 w-3.5" />
          {chassisTarget === null
            ? 'Select Non-RS5 or Real RS5 above'
            : chassisTarget === 'rs5'
              ? 'Download ODIS Package (.zip · Real RS5)'
              : 'Download ODIS Package (.zip · Non-RS5)'}
        </button>
        <p className="mt-1.5 text-center text-[10px] leading-snug text-zinc-500">
          100% ODIS-E compatible <span className="font-mono">.zip</span> (<span className="font-mono">7101</span> + custom <span className="font-mono">7102</span> + <span className="font-mono">1.xml</span>). Select the <span className="font-mono">.zip</span> directly in ODIS-E → <em>Write data set</em> (do not unzip).
        </p>
      </div>
    </aside>
  );
};
