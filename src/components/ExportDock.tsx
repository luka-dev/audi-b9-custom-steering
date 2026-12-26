import React, { useEffect, useState } from 'react';
import {
  Download,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
  Activity,
} from 'lucide-react';
import type { DetailedSafetyReport } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type BlockDiffSummary,
  type ChassisFeelState,
  type DriveSelectMode,
  type ExportFormat,
} from '../core/types';
import type { UiMode } from './HeaderBar';

interface ExportDockProps {
  uiMode: UiMode;
  activeMode: DriveSelectMode;
  chassisFeel: ChassisFeelState;
  safetyReport: DetailedSafetyReport;
  diff: BlockDiffSummary;
  modifiedModes: [boolean, boolean, boolean];
  onExport: (format: ExportFormat, customTag: string, allowUnsafe?: boolean) => void;
}

export const ExportDock: React.FC<ExportDockProps> = ({
  uiMode,
  activeMode,
  chassisFeel,
  safetyReport,
  diff,
  modifiedModes,
  onExport,
}) => {
  const [exportTag, setExportTag] = useState<string>('custom');
  const [confirmUnsafe, setConfirmUnsafe] = useState<boolean>(false);
  const { cockpitMetrics: m, overall, violations } = safetyReport;
  const isDanger = overall.severity === 'danger';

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
    <aside className="flex flex-col gap-3 lg:sticky lg:top-[96px] lg:self-start">
      {/* Live Steering Feel Radar Card */}
      <div className="rounded-xl border border-zinc-800 bg-zinc-900/80 p-3">
        <div className="mb-2 flex items-center justify-between">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
            <Activity className="h-3.5 w-3.5 text-amber-400" />
            Steering Preview ({DRIVE_SELECT_LABELS[activeMode]})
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
          {/* Spacious 124x98 Radar SVG so outer labels never touch edges */}
          <div className="relative flex h-24 w-[112px] shrink-0 items-center justify-center">
            {(() => {
              const cx = 62;
              const cy = 49;
              const rMax = 28;
              const pts = [
                [cx, cy - (m.parkingEasePct / 100) * rMax], // Top: Park
                [cx + (m.highwayWeightPct / 100) * rMax, cy], // Right: Hwy
                [cx, cy + (m.roadFeedbackPct / 100) * rMax], // Bottom: Road
                [cx - (m.autoCenteringPct / 100) * rMax, cy], // Left: Return
              ];
              const poly = pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join(' ');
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
                    points={poly}
                    fill="rgba(56, 189, 248, 0.24)"
                    stroke="#38bdf8"
                    strokeWidth="1.75"
                  />
                  {pts.map(([x, y], idx) => (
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
            {uiMode === 'pro' ? 'Export Master ZDC FRF' : 'Export Master ZDC'}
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

        <div className="mb-2 flex items-center gap-2 text-xs">
          <label htmlFor="export-tag-input" className="text-zinc-500">
            File tag:
          </label>
          <input
            id="export-tag-input"
            type="text"
            value={exportTag}
            onChange={(e) => setExportTag(e.target.value)}
            className="flex-1 rounded border border-zinc-700 bg-zinc-950 px-2 py-1 font-mono text-xs text-zinc-100 outline-none focus:border-amber-500"
          />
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
          disabled={isDanger && !confirmUnsafe}
          onClick={() => onExport('frf', exportTag, isDanger && confirmUnsafe)}
          className={`flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
            isDanger && !confirmUnsafe
              ? 'cursor-not-allowed bg-zinc-800 text-zinc-500'
              : isDanger
                ? 'bg-rose-500 text-zinc-950 hover:bg-rose-400'
                : 'bg-amber-500 text-zinc-950 hover:bg-amber-400'
          }`}
        >
          <Download className="h-3.5 w-3.5" />
          Download Master ZDC (.frf)
        </button>
      </div>
    </aside>
  );
};
