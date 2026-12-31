import React, { useEffect, useMemo, useState } from 'react';
import {
  Download,
  AlertTriangle,
  ShieldCheck,
  ShieldAlert,
} from 'lucide-react';
import type { PresetsByMode, SlotPresetTag } from '../App';
import type { OemReferenceId } from '../core/oemReferences';
import type { DetailedSafetyReport } from '../core/safetyLimits';
import {
  DRIVE_SELECT_LABELS,
  type BlockDiffSummary,
  type ChassisFeelState,
  type DriveSelectMode,
  type ExportFormat,
  type OdisChassisTarget,
  type Parsed7102,
} from '../core/types';
import type { UiMode } from './HeaderBar';
import { LiveExplorerCard } from './LiveExplorerCard';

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
  parsedCurrent: Parsed7102;
  compareRefId: OemReferenceId;
  presetsByMode: PresetsByMode;
  modeReports: [DetailedSafetyReport, DetailedSafetyReport, DetailedSafetyReport];
  chassisFeel: ChassisFeelState;
  safetyReport: DetailedSafetyReport;
  diff: BlockDiffSummary;
  modifiedModes: [boolean, boolean, boolean];
  chassisTarget: OdisChassisTarget | null;
  onChangeCompareRefId: (id: OemReferenceId) => void;
  onChangeChassisTarget: (target: OdisChassisTarget) => void;
  onSelectMode: (mode: DriveSelectMode) => void;
  onExport: (format: ExportFormat, customTag: string, allowUnsafe?: boolean) => void;
}

export const ExportDock: React.FC<ExportDockProps> = ({
  uiMode,
  activeMode,
  parsedCurrent,
  compareRefId,
  presetsByMode,
  modeReports,
  chassisFeel,
  safetyReport,
  diff,
  modifiedModes,
  chassisTarget,
  onChangeCompareRefId,
  onChangeChassisTarget,
  onSelectMode,
  onExport,
}) => {
  const autoTag = useMemo(() => deriveAutoExportTag(presetsByMode), [presetsByMode]);
  const [manualTag, setManualTag] = useState<string | null>(null);
  const [confirmUnsafe, setConfirmUnsafe] = useState<boolean>(false);
  const { overall, violations } = safetyReport;
  const isDanger = overall.severity === 'danger';
  const effectiveTag = manualTag ?? autoTag;

  useEffect(() => {
    setConfirmUnsafe(false);
  }, [isDanger, parsedCurrent.bytes]);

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

  return (
    <aside className="flex flex-col gap-3 lg:sticky lg:top-[64px] lg:self-start">
      <LiveExplorerCard
        uiMode={uiMode}
        activeMode={activeMode}
        parsedCurrent={parsedCurrent}
        compareRefId={compareRefId}
        presetsByMode={presetsByMode}
        modeReports={modeReports}
        chassisFeel={chassisFeel}
        safetyReport={safetyReport}
        onChangeCompareRefId={onChangeCompareRefId}
        onSelectMode={onSelectMode}
      />

      {/* Violations Banner */}
      {violations.length > 0 && (
        <div
          className={`space-y-1.5 rounded-xl border p-2.5 text-[11px] ${
            overall.severity === 'danger'
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-amber-500/40 bg-amber-500/10 text-amber-200'
          }`}
        >
          {violations.length > 1 && (
            <div className="text-[10px] font-semibold uppercase tracking-wide opacity-80">
              {violations.length} safety issues detected
            </div>
          )}
          {violations.map((v) => (
            <div key={v.code} className="border-t border-current/15 pt-1.5 first:border-t-0 first:pt-0">
              <div className="mb-0.5 flex items-center gap-1.5 font-semibold">
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
                <span>{v.title}</span>
              </div>
              <div className="text-[10px] leading-snug opacity-90">{v.details}</div>
            </div>
          ))}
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

        {diff.otherOffsets.length > 0 && (
          <div className="mb-2 flex items-center gap-1.5 rounded border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {diff.otherOffsets.length} bytes modified outside standard steering maps.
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
            This ODIS-E <span className="font-mono">X0411</span> package targets{' '}
            <span className="font-mono font-semibold">8W0909144J (0411)</span> (SW{' '}
            <span className="font-mono">H/0410</span> shares the <span className="font-mono">7102</span>{' '}
            table layout, while earlier software such as{' '}
            <span className="font-mono">8W0909144G / 0409</span> has a <span className="font-mono">-4 B</span>{' '}
            table shift and is rejected by ODIS-E — flash the official OEM firmware via ODIS-E (
            <em>042 Flashing</em>) first).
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
