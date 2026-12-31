import React, { useRef } from 'react';
import {
  RotateCcw,
  Undo2,
  Redo2,
  Upload,
  ShieldAlert,
  ShieldCheck,
  Gauge,
  Grid3X3,
  Shield,
} from 'lucide-react';
import { formatHex32 } from '../core/crc32';
import {
  DRIVE_SELECT_LABELS,
  type AsilSafetyWarning,
  type DriveSelectMode,
} from '../core/types';

export type WorkspaceTab = 'cockpit' | 'maps' | 'safety';
export type UiMode = 'simple' | 'pro';

interface HeaderBarProps {
  uiMode: UiMode;
  sourceLabel: string;
  trailerCrc: number;
  trailerCrcValid: boolean;
  asilWarning: AsilSafetyWarning;
  activeMode: DriveSelectMode;
  activeTab: WorkspaceTab;
  modifiedModes: [boolean, boolean, boolean];
  canUndo: boolean;
  canRedo: boolean;
  changedBytesCount: number;
  onChangeUiMode: (mode: UiMode) => void;
  onChangeMode: (mode: DriveSelectMode) => void;
  onChangeTab: (tab: WorkspaceTab) => void;
  onUndo: () => void;
  onRedo: () => void;
  onResetAll: () => void;
  onImportZip: (file: File) => void;
}

export const HeaderBar: React.FC<HeaderBarProps> = ({
  uiMode,
  sourceLabel,
  trailerCrc,
  trailerCrcValid,
  asilWarning,
  activeMode,
  activeTab,
  modifiedModes,
  canUndo,
  canRedo,
  changedBytesCount,
  onChangeUiMode,
  onChangeMode,
  onChangeTab,
  onUndo,
  onRedo,
  onResetAll,
  onImportZip,
}) => {
  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const asilBadgeClass =
    asilWarning.severity === 'ok'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : asilWarning.severity === 'warn'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/50 bg-rose-500/15 text-rose-300';

  const shortSafetyText =
    asilWarning.severity === 'ok'
      ? 'Safe'
      : asilWarning.severity === 'warn'
        ? 'Warn'
        : 'Danger';

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/95 px-4 py-2 backdrop-blur">
      <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-2">
        {/* Brand + Master ZDC Badge */}
        <div className="flex items-center gap-2">
          <span className="text-sm font-bold tracking-tight text-zinc-100">
            Audi B9 EPS Studio
          </span>
          <span
            className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-400"
            title={`${sourceLabel} · ODIS-E X0411 target: 8W0909144J (0411); H/0410 shares 7102 layout; update G/0409 first`}
          >
            8W0909144J · 0411
          </span>
          {uiMode === 'pro' && (
            <span
              className={`hidden font-mono text-[10px] sm:inline ${
                trailerCrcValid ? 'text-emerald-400' : 'text-rose-400'
              }`}
              title={sourceLabel}
            >
              CRC 0x{formatHex32(trailerCrc)}
            </span>
          )}
        </div>

        {/* Center: Simple/Pro Switch + Optional Pro Tabs + Drive Select */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                onChangeUiMode('simple');
                onChangeTab('cockpit');
              }}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                uiMode === 'simple'
                  ? 'bg-sky-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Simple
            </button>
            <button
              type="button"
              onClick={() => onChangeUiMode('pro')}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                uiMode === 'pro'
                  ? 'bg-amber-500 text-zinc-950'
                  : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Pro
            </button>
          </div>

          {uiMode === 'pro' && (
            <nav className="inline-flex rounded-lg border border-zinc-800 bg-zinc-900 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => onChangeTab('cockpit')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  activeTab === 'cockpit'
                    ? 'bg-sky-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Gauge className="h-3.5 w-3.5" />
                Feel
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('maps')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  activeTab === 'maps'
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Grid3X3 className="h-3.5 w-3.5" />
                Matrices
              </button>
              <button
                type="button"
                onClick={() => onChangeTab('safety')}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition-colors ${
                  activeTab === 'safety'
                    ? 'bg-emerald-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                <Shield className="h-3.5 w-3.5" />
                Limits &amp; Diff
              </button>
            </nav>
          )}

          {/* Drive Select Switcher with hotkeys (1/2/3) & modified dots */}
          <div className="inline-flex items-center rounded-lg border border-amber-500/30 bg-zinc-900 p-0.5 text-xs">
            <span className="hidden px-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500 sm:inline">
              Drive Select
            </span>
            {([0, 1, 2] as DriveSelectMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMode(m)}
                title={`${DRIVE_SELECT_LABELS[m]} (shortcut: ${m + 1})`}
                className={`relative inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition-colors ${
                  activeMode === m
                    ? 'bg-amber-500 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span>{DRIVE_SELECT_LABELS[m]}</span>
                {modifiedModes[m] && (
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      activeMode === m ? 'bg-zinc-950' : 'bg-sky-400'
                    }`}
                    title={`${DRIVE_SELECT_LABELS[m]} customized vs stock`}
                  />
                )}
              </button>
            ))}
          </div>
        </div>

        {/* Status Pill + History + Reset */}
        <div className="flex items-center gap-1.5">
          <div
            title={asilWarning.message}
            className={`hidden items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium md:inline-flex ${asilBadgeClass}`}
          >
            {asilWarning.severity === 'ok' ? (
              <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
            )}
            <span>{shortSafetyText}</span>
          </div>

          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo (Ctrl/Cmd+Z)"
            className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-35 hover:bg-zinc-800"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo (Ctrl/Cmd+Shift+Z)"
            className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-35 hover:bg-zinc-800"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={changedBytesCount === 0}
            onClick={onResetAll}
            title="Reset entire ZDC back to OEM baseline"
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-40 hover:border-rose-500/40 hover:text-rose-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {uiMode === 'pro' ? `Reset (${changedBytesCount}B)` : 'Reset'}
          </button>

          <input
            ref={zipInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportZip(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => zipInputRef.current?.click()}
            title="Restore all steering settings from an ODIS .zip package"
            className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 bg-sky-500/10 px-2 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/20"
          >
            <Upload className="h-3.5 w-3.5" />
            Import .zip
          </button>
        </div>
      </div>
    </header>
  );
};
