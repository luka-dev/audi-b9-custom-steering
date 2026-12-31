import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { B9_8W0909144_PROFILE } from './core/catalog/b9_8w0909144';
import {
  applyChassisFeelAxis,
  applyMasterChassisFeel,
  applyModeReturnAxis,
  CHASSIS_OFFSETS,
  copyModeReturnSlot,
  readChassisFeel,
  resetChassisFeelFromBase,
  resetModeReturnFromBase,
  type ChassisAxisId,
  type ModeReturnAxisId,
} from './core/chassisFeel';
import { withRecalculatedTrailerCrc32 } from './core/crc32';
import {
  diffBlocks7102,
  parse7102,
  writeCurveCellsBatch,
  writeCurveCellY,
  writeModeGain,
} from './core/mapCodec';
import {
  exportEditedArtifact,
  importOdisZipProfile,
  loadStockWorkspace,
  type LoadedWorkspace,
} from './core/packageService';
import type { OemReferenceId } from './core/oemReferences';
import { applyPresetRecipe, type QuickRecipeId } from './core/presets';
import {
  applyParkingAndHighwayWeight,
  evaluateDetailedSafety,
  type DetailedSafetyReport,
} from './core/safetyLimits';
import {
  applyProgressiveSpeedCurve,
  copyModeFromDonor,
  scaleLayerMode,
} from './core/transforms';
import {
  DRIVE_SELECT_LABELS,
  type CurveLayerId,
  type DriveSelectMode,
  type ExportFormat,
  type OdisChassisTarget,
} from './core/types';
import { DiffSafetyTab } from './components/DiffSafetyTab';
import { ExportDock } from './components/ExportDock';
import { FeelCockpitTab } from './components/FeelCockpitTab';
import { HeaderBar, type UiMode, type WorkspaceTab } from './components/HeaderBar';
import { MapsEditorTab } from './components/MapsEditorTab';

function downloadBytes(fileName: string, bytes: Uint8Array, mimeType: string) {
  const safeCopy = new Uint8Array(bytes);
  const blob = new Blob([safeCopy], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type SlotPresetTag = QuickRecipeId | 'custom';
export type PresetsByMode = [SlotPresetTag, SlotPresetTag, SlotPresetTag];

interface HistoryEntry {
  bytes: Uint8Array;
  refStock: Uint8Array;
  presetsByMode: PresetsByMode;
}

const MAX_HISTORY_ENTRIES = 120;

const STOCK_SLOTS: PresetsByMode = ['as_4_5_stock', 'as_4_5_stock', 'as_4_5_stock'];

function detectModifiedModes(currentBytes: Uint8Array, base: Uint8Array): [boolean, boolean, boolean] {
  const c14Spec = B9_8W0909144_PROFILE.layers.curve14;
  const c10Spec = B9_8W0909144_PROFILE.layers.curve10;
  return ([0, 1, 2] as DriveSelectMode[]).map((m) => {
    const rowChanged = (spec: typeof c14Spec) => {
      for (let b = 0; b < spec.speedBands; b++) {
        const off = spec.tableOffset + (b * spec.modeCount + m) * spec.strideBytes;
        for (let k = 0; k < spec.strideBytes; k++) {
          if (currentBytes[off + k] !== base[off + k]) return true;
        }
      }
      return false;
    };
    const gainChanged =
      currentBytes[0x02cb + m] !== base[0x02cb + m] ||
      currentBytes[0x02ce + m] !== base[0x02ce + m];
    const retScalarChanged =
      currentBytes[CHASSIS_OFFSETS.returnAttackModeStart + m * 2] !==
        base[CHASSIS_OFFSETS.returnAttackModeStart + m * 2] ||
      currentBytes[CHASSIS_OFFSETS.returnAttackModeStart + m * 2 + 1] !==
        base[CHASSIS_OFFSETS.returnAttackModeStart + m * 2 + 1] ||
      currentBytes[CHASSIS_OFFSETS.returnStrengthModeStart + m * 2] !==
        base[CHASSIS_OFFSETS.returnStrengthModeStart + m * 2] ||
      currentBytes[CHASSIS_OFFSETS.returnStrengthModeStart + m * 2 + 1] !==
        base[CHASSIS_OFFSETS.returnStrengthModeStart + m * 2 + 1];
    return rowChanged(c14Spec) || rowChanged(c10Spec) || gainChanged || retScalarChanged;
  }) as [boolean, boolean, boolean];
}

export function App() {
  const [workspace] = useState<LoadedWorkspace>(() => {
    const ws = loadStockWorkspace('a5_0853');
    return {
      ...ws,
      sourceLabel: 'Master B9 ZDC (A4/A5/S4/S5/RS4/RS5)',
    };
  });
  const [historyState, setHistoryState] = useState<{
    entries: HistoryEntry[];
    idx: number;
  }>(() => ({
    entries: [
      {
        bytes: workspace.baseBlock7102,
        refStock: workspace.baseBlock7102,
        presetsByMode: [...STOCK_SLOTS],
      },
    ],
    idx: 0,
  }));

  const [uiMode, setUiMode] = useState<UiMode>('simple');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('cockpit');
  const [activeLayer, setActiveLayer] = useState<CurveLayerId>('curve14');
  const [activeMode, setActiveMode] = useState<DriveSelectMode>(2); // Dynamic default
  const [cockpitScope, setCockpitScope] = useState<'current_mode' | 'all_modes'>('current_mode');
  const [selectedBand, setSelectedBand] = useState<number>(2); // ~40 km/h
  const [showDelta, setShowDelta] = useState<boolean>(true);
  const [chassisTarget, setChassisTarget] = useState<OdisChassisTarget | null>(null);
  const [compareRefId, setCompareRefId] = useState<OemReferenceId>('a5_0853');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastCoalesceRef = useRef<{ key: string; at: number } | null>(null);
  const strokeBaseRef = useRef<{ key: string; idx: number; entry: HistoryEntry } | null>(null);

  const currentEntry = historyState.entries[historyState.idx];
  const currentBytes = currentEntry.bytes;
  const currentRefStock = currentEntry.refStock;
  const presetsByMode = currentEntry.presetsByMode;
  const activePresetId =
    presetsByMode[activeMode] === 'custom' ? null : (presetsByMode[activeMode] as QuickRecipeId);

  const commitBytes = useCallback(
    (
      nextBytes: Uint8Array,
      options?: {
        refStock?: Uint8Array;
        presetsByMode?: PresetsByMode;
        markMode?: DriveSelectMode | 'all' | 'none';
        slotTag?: SlotPresetTag;
        coalesceKey?: string;
      },
    ) => {
      const now = Date.now();
      const cKey = options?.coalesceKey;
      const prevCoalesce = lastCoalesceRef.current;
      const shouldCoalesce =
        Boolean(cKey) &&
        prevCoalesce !== null &&
        prevCoalesce.key === cKey &&
        (cKey!.startsWith('stroke:') || now - prevCoalesce.at < 750);
      lastCoalesceRef.current = cKey ? { key: cKey, at: now } : null;

      setHistoryState((prev) => {
        const cur = prev.entries[prev.idx];
        let nextSlots: PresetsByMode = options?.presetsByMode
          ? ([...options.presetsByMode] as PresetsByMode)
          : ([...cur.presetsByMode] as PresetsByMode);
        if (!options?.presetsByMode && options?.markMode !== 'none') {
          const tag = options?.slotTag ?? 'custom';
          if (options?.markMode === 'all') {
            nextSlots = [tag, tag, tag];
          } else if (options?.markMode !== undefined) {
            nextSlots[options.markMode] = tag;
          } else {
            nextSlots[activeMode] = tag;
          }
        }
        const nextEntry: HistoryEntry = {
          bytes: nextBytes,
          refStock: options?.refStock ?? cur.refStock,
          presetsByMode: nextSlots,
        };
        if (shouldCoalesce && prev.idx === prev.entries.length - 1 && prev.idx > 0) {
          const updated = prev.entries.slice(0, prev.idx).concat(nextEntry);
          return { entries: updated, idx: updated.length - 1 };
        }
        let nextEntries = [...prev.entries.slice(0, prev.idx + 1), nextEntry];
        if (nextEntries.length > MAX_HISTORY_ENTRIES) {
          nextEntries = nextEntries.slice(nextEntries.length - MAX_HISTORY_ENTRIES);
        }
        return { entries: nextEntries, idx: nextEntries.length - 1 };
      });
      setErrorMsg(null);
    },
    [activeMode],
  );

  // Functional updater avoids stale-closure overwrites during rapid brush strokes (H1/H2/L6).
  const commitBytesFromLatest = useCallback(
    (
      updater: (latestBytes: Uint8Array) => Uint8Array,
      options?: {
        markMode?: DriveSelectMode | 'all' | 'none';
        slotTag?: SlotPresetTag;
        coalesceKey?: string;
      },
    ) => {
      const now = Date.now();
      const cKey = options?.coalesceKey;
      const prevCoalesce = lastCoalesceRef.current;
      const shouldCoalesce =
        Boolean(cKey) &&
        prevCoalesce !== null &&
        prevCoalesce.key === cKey &&
        (cKey!.startsWith('stroke:') || now - prevCoalesce.at < 750);
      lastCoalesceRef.current = cKey ? { key: cKey, at: now } : null;

      let caughtError: string | null = null;
      setHistoryState((prev) => {
        const cur = prev.entries[prev.idx];
        // Remember pre-stroke entry so Esc mid-drag can cleanly cancel and restore.
        if (cKey?.startsWith('stroke:') && strokeBaseRef.current?.key !== cKey) {
          strokeBaseRef.current = { key: cKey, idx: prev.idx, entry: cur };
        }
        let nextBytes: Uint8Array;
        try {
          nextBytes = updater(cur.bytes);
        } catch (err) {
          caughtError = err instanceof Error ? err.message : String(err);
          return prev;
        }
        // Always allow coalesced stroke updates even when returning to equal bytes (H2).
        if (nextBytes === cur.bytes && !shouldCoalesce) {
          return prev;
        }
        let nextSlots: PresetsByMode = [...cur.presetsByMode] as PresetsByMode;
        if (options?.markMode !== 'none') {
          const tag = options?.slotTag ?? 'custom';
          if (options?.markMode === 'all') {
            nextSlots = [tag, tag, tag];
          } else if (options?.markMode !== undefined) {
            nextSlots[options.markMode] = tag;
          } else {
            nextSlots[activeMode] = tag;
          }
        }
        const nextEntry: HistoryEntry = {
          bytes: nextBytes,
          refStock: cur.refStock,
          presetsByMode: nextSlots,
        };
        if (shouldCoalesce && prev.idx === prev.entries.length - 1 && prev.idx > 0) {
          const updated = prev.entries.slice(0, prev.idx).concat(nextEntry);
          return { entries: updated, idx: updated.length - 1 };
        }
        let nextEntries = [...prev.entries.slice(0, prev.idx + 1), nextEntry];
        if (nextEntries.length > MAX_HISTORY_ENTRIES) {
          nextEntries = nextEntries.slice(nextEntries.length - MAX_HISTORY_ENTRIES);
        }
        return { entries: nextEntries, idx: nextEntries.length - 1 };
      });
      setErrorMsg(caughtError);
    },
    [activeMode],
  );

  // Keyboard shortcuts: 1/2/3 for Drive Select, Cmd/Ctrl+Z (+Shift) for Undo/Redo
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        lastCoalesceRef.current = null;
        strokeBaseRef.current = null;
        if (e.shiftKey) {
          setHistoryState((prev) => ({
            ...prev,
            idx: Math.min(prev.entries.length - 1, prev.idx + 1),
          }));
        } else {
          setHistoryState((prev) => ({ ...prev, idx: Math.max(0, prev.idx - 1) }));
        }
        setErrorMsg(null);
        return;
      }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === '1') setActiveMode(0);
        else if (e.key === '2') setActiveMode(1);
        else if (e.key === '3') setActiveMode(2);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const parsedCurrent = useMemo(() => parse7102(currentBytes), [currentBytes]);
  const parsedStock = useMemo(() => parse7102(currentRefStock), [currentRefStock]);

  const modeReports = useMemo<[DetailedSafetyReport, DetailedSafetyReport, DetailedSafetyReport]>(
    () => [
      evaluateDetailedSafety(parsedCurrent, parsedStock, 0),
      evaluateDetailedSafety(parsedCurrent, parsedStock, 1),
      evaluateDetailedSafety(parsedCurrent, parsedStock, 2),
    ],
    [parsedCurrent, parsedStock],
  );

  // Worst severity across all 3 Drive Select slots so exporting is never blind to another DS danger
  const safetyReport = useMemo<DetailedSafetyReport>(() => {
    const rank = { ok: 0, warn: 1, danger: 2 } as const;
    const activeRep = modeReports[activeMode];
    let worstMode: DriveSelectMode = activeMode;
    for (const m of [0, 1, 2] as DriveSelectMode[]) {
      if (rank[modeReports[m].overall.severity] > rank[modeReports[worstMode].overall.severity]) {
        worstMode = m;
      }
    }
    if (worstMode === activeMode) return activeRep;
    const worstRep = modeReports[worstMode];
    return {
      ...activeRep,
      violations: worstRep.violations.map((v) => ({
        ...v,
        title: `[${DRIVE_SELECT_LABELS[worstMode]}] ${v.title}`,
      })),
      overall: {
        ...worstRep.overall,
        message: `[${DRIVE_SELECT_LABELS[worstMode]}] ${worstRep.overall.message}`,
      },
    };
  }, [modeReports, activeMode]);

  const diff = useMemo(
    () => diffBlocks7102(currentBytes, currentRefStock),
    [currentBytes, currentRefStock],
  );

  // Warn before accidental reload/tab close when there are unsaved steering edits
  useEffect(() => {
    if (diff.totalChangedBytes === 0) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [diff.totalChangedBytes]);

  const chassisFeel = useMemo(() => readChassisFeel(currentBytes), [currentBytes]);

  // Detect per-Drive-Select modifications vs active OEM baseline for dot indicators in HeaderBar
  const modifiedModes = useMemo<[boolean, boolean, boolean]>(
    () => detectModifiedModes(currentBytes, currentRefStock),
    [currentBytes, currentRefStock],
  );

  const modeEditedRows = useMemo(() => {
    const all = activeLayer === 'curve14' ? parsedCurrent.curve14 : parsedCurrent.curve10;
    return all.filter((r) => r.mode === activeMode);
  }, [activeLayer, activeMode, parsedCurrent]);

  const modeStockRows = useMemo(() => {
    const all = activeLayer === 'curve14' ? parsedStock.curve14 : parsedStock.curve10;
    return all.filter((r) => r.mode === activeMode);
  }, [activeLayer, activeMode, parsedStock]);

  const handleScaleBand = (band: number, factor: number) => {
    const includeZeroBand = activeLayer === 'curve14' || band === 0;
    commitBytes(
      scaleLayerMode(currentBytes, activeLayer, activeMode, factor, {
        bands: [band],
        includeZeroBand,
      }),
    );
  };

  const handleResetBand = (band: number) => {
    const spec = B9_8W0909144_PROFILE.layers[activeLayer];
    const rowOff = spec.tableOffset + (band * spec.modeCount + activeMode) * spec.strideBytes;
    const out = new Uint8Array(currentBytes);
    out.set(currentRefStock.subarray(rowOff, rowOff + spec.strideBytes), rowOff);
    commitBytes(withRecalculatedTrailerCrc32(out));
  };

  const handleApplyQuickRecipe = (
    recipe: QuickRecipeId,
    scope: 'current_mode' | 'all_modes',
  ) => {
    try {
      if (recipe === 'as_4_5_stock' && scope === 'all_modes') {
        commitBytes(new Uint8Array(workspace.baseBlock7102), {
          refStock: workspace.baseBlock7102,
          presetsByMode: [...STOCK_SLOTS],
        });
        return;
      }
      if (recipe === 'oem_stock') {
        commitBytes(new Uint8Array(currentRefStock), {
          refStock: currentRefStock,
          presetsByMode: [...STOCK_SLOTS],
        });
        return;
      }

      const effectiveScope = recipe === 'split_ds' ? 'all_modes' : scope;
      const startBytes = effectiveScope === 'all_modes' ? workspace.baseBlock7102 : currentBytes;
      const next = applyPresetRecipe(
        startBytes,
        workspace.baseBlock7102,
        recipe,
        activeMode,
        effectiveScope,
        {
          asStock7102: workspace.baseBlock7102,
        },
      );
      if (effectiveScope === 'all_modes') {
        commitBytes(next, {
          refStock: workspace.baseBlock7102,
          presetsByMode: [recipe, recipe, recipe],
        });
      } else {
        commitBytes(next, {
          refStock: workspace.baseBlock7102,
          markMode: activeMode,
          slotTag: recipe,
        });
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleImportZip = async (file: File) => {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const imported = importOdisZipProfile(file.name, bytes);
      const changed = detectModifiedModes(imported.block7102Bytes, workspace.baseBlock7102);
      const restoredSlots: PresetsByMode = [
        changed[0] ? 'custom' : 'as_4_5_stock',
        changed[1] ? 'custom' : 'as_4_5_stock',
        changed[2] ? 'custom' : 'as_4_5_stock',
      ];
      commitBytes(imported.block7102Bytes, {
        refStock: workspace.baseBlock7102,
        presetsByMode: restoredSlots,
      });
      setChassisTarget(imported.detectedChassisTarget);
      const targetNote =
        imported.detectedChassisTarget === 'rs5'
          ? ' · Target detected: Real RS5 (7101: 0888)'
          : imported.detectedChassisTarget === 'standard'
            ? ' · Target detected: Non-RS5 (7101: 0842)'
            : ' · Chassis target not detected — select Non-RS5 or Real RS5 before export';
      setStatusMsg(`${imported.sourceLabel}${targetNote}`);
      setErrorMsg(null);
    } catch (e) {
      setStatusMsg(null);
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleExport = (
    format: ExportFormat,
    customTag: string,
    allowUnsafe = false,
  ) => {
    try {
      if (!chassisTarget) {
        setErrorMsg('Please select whether this car is a Real RS5 or Non-RS5 (A4/S4/A5/S5/RS4) before downloading.');
        return;
      }
      if (safetyReport.overall.severity === 'danger' && !allowUnsafe) {
        setErrorMsg('Unsafe calibration detected (danger). Resolve highlighted issues or explicitly confirm override in Export.');
        return;
      }
      const artifact = exportEditedArtifact(
        workspace,
        currentBytes,
        format,
        customTag,
        chassisTarget,
      );
      downloadBytes(artifact.fileName, artifact.bytes, artifact.mimeType);
      setErrorMsg(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const activeGain =
    activeLayer === 'curve14'
      ? parsedCurrent.modeGains.curve14[activeMode]
      : parsedCurrent.modeGains.curve10[activeMode];

  const visibleTab = uiMode === 'simple' ? 'cockpit' : activeTab;

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      <HeaderBar
        uiMode={uiMode}
        sourceLabel={workspace.sourceLabel}
        trailerCrc={parsedCurrent.trailerCrcStored}
        trailerCrcValid={parsedCurrent.trailerCrcValid}
        asilWarning={safetyReport.overall}
        activeMode={activeMode}
        activeTab={visibleTab}
        modifiedModes={modifiedModes}
        canUndo={historyState.idx > 0}
        canRedo={historyState.idx < historyState.entries.length - 1}
        changedBytesCount={diff.totalChangedBytes}
        onChangeUiMode={setUiMode}
        onChangeMode={setActiveMode}
        onChangeTab={setActiveTab}
        onUndo={() => {
          lastCoalesceRef.current = null;
          strokeBaseRef.current = null;
          setHistoryState((prev) => ({ ...prev, idx: Math.max(0, prev.idx - 1) }));
          setErrorMsg(null);
        }}
        onRedo={() => {
          lastCoalesceRef.current = null;
          strokeBaseRef.current = null;
          setHistoryState((prev) => ({
            ...prev,
            idx: Math.min(prev.entries.length - 1, prev.idx + 1),
          }));
          setErrorMsg(null);
        }}
        onResetAll={() => {
          setStatusMsg(null);
          commitBytes(new Uint8Array(currentRefStock), {
            refStock: currentRefStock,
            presetsByMode: [...STOCK_SLOTS],
          });
        }}
        onImportZip={handleImportZip}
      />

      {statusMsg && (
        <div className="mx-auto mt-3 max-w-[1640px] px-4">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
            <span>{statusMsg}</span>
            <button
              type="button"
              onClick={() => setStatusMsg(null)}
              className="rounded border border-emerald-400/40 px-1.5 py-0.5 text-[10px] hover:bg-emerald-500/25"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="mx-auto mt-3 max-w-[1640px] px-4">
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs text-rose-200">
            <span>{errorMsg}</span>
            <button
              type="button"
              onClick={() => setErrorMsg(null)}
              className="rounded border border-rose-400/40 px-1.5 py-0.5 text-[10px] hover:bg-rose-500/25"
            >
              Dismiss
            </button>
          </div>
        </div>
      )}

      <main className="mx-auto grid max-w-[1640px] grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_340px]">
        <section className="min-w-0">
          {visibleTab === 'cockpit' && (
            <FeelCockpitTab
              uiMode={uiMode}
              activeMode={activeMode}
              scope={cockpitScope}
              activePresetId={activePresetId}
              parsedCurrent={parsedCurrent}
              parsedStock={parsedStock}
              chassisFeel={chassisFeel}
              onChangeScope={setCockpitScope}
              onChangeParkHighway={(pPct, hPct, changedAxis) =>
                commitBytes(
                  applyParkingAndHighwayWeight(
                    currentBytes,
                    currentRefStock,
                    activeMode,
                    pPct,
                    hPct,
                    changedAxis,
                  ),
                  { coalesceKey: `park_hwy_${changedAxis}_${activeMode}` },
                )
              }
              onChangeMasterChassis={(score) =>
                commitBytes(applyMasterChassisFeel(currentBytes, score), {
                  markMode: 'none',
                  coalesceKey: 'master_chassis',
                })
              }
              onChangeChassisAxis={(axis: ChassisAxisId, score: number) =>
                commitBytes(applyChassisFeelAxis(currentBytes, axis, score), {
                  markMode: 'none',
                  coalesceKey: `chassis_${axis}`,
                })
              }
              onChangeModeAxis={(axis: ModeReturnAxisId, score: number) =>
                commitBytes(applyModeReturnAxis(currentBytes, activeMode, axis, score), {
                  coalesceKey: `mode_${activeMode}_${axis}`,
                })
              }
              onChangeModeCombinedReturn={(score) => {
                const step1 = applyModeReturnAxis(currentBytes, activeMode, 'returnStrength', score);
                const step2 = applyModeReturnAxis(step1, activeMode, 'returnAttack', score);
                commitBytes(step2, { coalesceKey: `return_combined_${activeMode}` });
              }}
              onCopyFromDsMode={(sourceMode) => {
                const withMaps = copyModeFromDonor(
                  currentBytes,
                  currentBytes,
                  activeMode,
                  sourceMode,
                  'both',
                );
                commitBytes(copyModeReturnSlot(withMaps, activeMode, sourceMode), {
                  markMode: activeMode,
                  slotTag: presetsByMode[sourceMode],
                });
              }}
              onResetWeightMode={() =>
                commitBytes(
                  copyModeFromDonor(
                    currentBytes,
                    currentRefStock,
                    activeMode,
                    activeMode,
                    'curve14',
                  ),
                )
              }
              onResetChassisGlobal={() =>
                commitBytes(resetChassisFeelFromBase(currentBytes, currentRefStock), {
                  markMode: 'none',
                })
              }
              onResetReturnMode={() =>
                commitBytes(resetModeReturnFromBase(currentBytes, currentRefStock, activeMode))
              }
              onApplyQuickRecipe={handleApplyQuickRecipe}
            />
          )}

          {visibleTab === 'maps' && (
            <MapsEditorTab
              activeLayer={activeLayer}
              activeMode={activeMode}
              selectedBand={selectedBand}
              showDelta={showDelta}
              modeGainValue={activeGain}
              parsedCurrent={parsedCurrent}
              compareRefId={compareRefId}
              modeEditedRows={modeEditedRows}
              modeStockRows={modeStockRows}
              onChangeLayer={setActiveLayer}
              onSelectBand={setSelectedBand}
              onToggleDelta={setShowDelta}
              onCellChange={(rowIdx, pIdx, val) =>
                commitBytes(writeCurveCellY(currentBytes, activeLayer, rowIdx, pIdx, val))
              }
              onCellsBatchChange={(edits, coalesceKey) =>
                commitBytesFromLatest(
                  (latestBytes) => writeCurveCellsBatch(latestBytes, activeLayer, edits),
                  coalesceKey ? { coalesceKey } : undefined,
                )
              }
              onStrokeEnd={() => {
                lastCoalesceRef.current = null;
                strokeBaseRef.current = null;
              }}
              onCancelStroke={(strokeKey) => {
                const base = strokeBaseRef.current;
                lastCoalesceRef.current = null;
                strokeBaseRef.current = null;
                if (!base || base.key !== strokeKey) return;
                setHistoryState((prev) => {
                  const entries = prev.entries.slice(0, base.idx).concat(base.entry);
                  return { entries, idx: base.idx };
                });
                setErrorMsg(null);
              }}
              onScaleBand={handleScaleBand}
              onResetBand={handleResetBand}
              onApplyPresetScale={(factor, scope) =>
                commitBytes(
                  scaleLayerMode(
                    currentBytes,
                    activeLayer,
                    scope === 'all_modes' ? 'all' : activeMode,
                    factor,
                    { includeZeroBand: activeLayer === 'curve14' },
                  ),
                )
              }
              onApplyProgressiveCurve={(factors, scope) =>
                commitBytes(
                  applyProgressiveSpeedCurve(
                    currentBytes,
                    activeLayer,
                    scope === 'all_modes' ? 'all' : activeMode,
                    factors,
                  ),
                )
              }
              onChangeModeGain={(gain) =>
                commitBytes(writeModeGain(currentBytes, activeLayer, activeMode, gain))
              }
              onCopyCurrentModeToOther={(targetMode) =>
                commitBytes(
                  copyModeFromDonor(
                    currentBytes,
                    currentBytes,
                    targetMode,
                    activeMode,
                    activeLayer,
                  ),
                  { markMode: targetMode, slotTag: 'custom' },
                )
              }
            />
          )}

          {visibleTab === 'safety' && (
            <DiffSafetyTab
              parsedCurrent={parsedCurrent}
              parsedStock={parsedStock}
              safetyReport={safetyReport}
              diff={diff}
            />
          )}
        </section>

        {/* Pinned Right Export & Live Explorer Dock */}
        <ExportDock
          uiMode={uiMode}
          activeMode={activeMode}
          parsedCurrent={parsedCurrent}
          compareRefId={compareRefId}
          presetsByMode={presetsByMode}
          modeReports={modeReports}
          chassisFeel={chassisFeel}
          safetyReport={safetyReport}
          diff={diff}
          modifiedModes={modifiedModes}
          chassisTarget={chassisTarget}
          onChangeCompareRefId={setCompareRefId}
          onChangeChassisTarget={setChassisTarget}
          onSelectMode={setActiveMode}
          onExport={handleExport}
        />
      </main>
    </div>
  );
}

export default App;
