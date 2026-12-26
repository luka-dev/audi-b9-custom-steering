import React from 'react';
import {
  RotateCcw,
  Undo2,
  Redo2,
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
}) => {

  const asilBadgeClass =
    asilWarning.severity === 'ok'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
      : asilWarning.severity === 'warn'
        ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
        : 'border-rose-500/50 bg-rose-500/15 text-rose-300';

  const simpleSafetyText =
    asilWarning.severity === 'ok'
      ? 'Safe — ready to flash'
      : asilWarning.severity === 'warn'
        ? 'High adjustment — verify after flash'
        : 'Unsafe boost delta — reduce slider';

  return (
    <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/95 px-4 py-2 backdrop-blur">
      <div className="mx-auto flex max-w-[1640px] flex-wrap items-center justify-between gap-2">
        {/* Brand + Master ZDC Badge */}
        <div className="flex flex-wrap items-center gap-2">
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold tracking-tight text-zinc-100">
                Audi B9 EPS Studio
              </span>
              <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-400">
                Master ZDC FRF
              </span>
            </div>
            {uiMode === 'pro' && (
              <div className="text-[10px] text-zinc-500">
                {sourceLabel} · CRC32{' '}
                <span className={trailerCrcValid ? 'font-mono text-emerald-400' : 'font-mono text-rose-400'}>
                  0x{formatHex32(trailerCrc)}
                </span>
              </div>
            )}
          </div>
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

          {/* Drive Select Switcher with modified indicator dots */}
          <div className="inline-flex items-center rounded-lg border border-amber-500/30 bg-zinc-900 p-0.5 text-xs">
            <span className="px-1.5 text-[10px] font-medium uppercase tracking-wider text-zinc-500">
              Drive Select
            </span>
            {([0, 1, 2] as DriveSelectMode[]).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => onChangeMode(m)}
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

        {/* History + Reset */}
        <div className="flex items-center gap-1">
          <button
            type="button"
            disabled={!canUndo}
            onClick={onUndo}
            title="Undo"
            className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-35 hover:bg-zinc-800"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!canRedo}
            onClick={onRedo}
            title="Redo"
            className="inline-flex items-center rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-35 hover:bg-zinc-800"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={changedBytesCount === 0}
            onClick={onResetAll}
            className="inline-flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-900 px-2 py-1 text-xs text-zinc-300 disabled:opacity-40 hover:border-rose-500/40 hover:text-rose-300"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            {uiMode === 'pro' ? `Reset (${changedBytesCount}B)` : 'Reset'}
          </button>
        </div>
      </div>

      {/* Compact Safety & Target Strip */}
      <div className="mx-auto mt-1.5 flex max-w-[1640px] flex-wrap items-center gap-2 text-xs">
        <span className="rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 py-1 text-[11px] text-zinc-300">
          Audi B9 A4 / S4 / A5 / S5 / RS4 / RS5 · 0410 / 0411
        </span>

        <div className={`ml-auto flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[11px] ${asilBadgeClass}`}>
          {asilWarning.severity === 'ok' ? (
            <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ShieldAlert className="h-3.5 w-3.5 shrink-0" />
          )}
          <span>{uiMode === 'pro' ? asilWarning.message : simpleSafetyText}</span>
        </div>
      </div>
    </header>
  );
};
