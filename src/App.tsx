import { useCallback, useMemo, useRef, useState } from 'react';
import { B9_8W0909144_PROFILE } from './core/catalog/b9_8w0909144';
import {
  applyChassisFeelAxis,
  applyMasterChassisFeel,
  applyModeReturnAxis,
  CHASSIS_OFFSETS,
  copyModeReturnSlot,
  readChassisFeel,
  type ChassisAxisId,
  type ModeReturnAxisId,
} from './core/chassisFeel';
import { withRecalculatedTrailerCrc32 } from './core/crc32';
import {
  diffBlocks7102,
  parse7102,
  writeCurveCellY,
  writeModeGain,
} from './core/mapCodec';
import {
  exportEditedArtifact,
  loadStockWorkspace,
  type LoadedWorkspace,
} from './core/packageService';
import { applyPresetRecipe, type QuickRecipeId } from './core/presets';
import {
  applyParkingAndHighwayWeight,
  evaluateDetailedSafety,
} from './core/safetyLimits';
import {
  applyProgressiveSpeedCurve,
  copyModeFromDonor,
  scaleLayerMode,
} from './core/transforms';
import {
  type CurveLayerId,
  type DriveSelectMode,
  type ExportFormat,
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

interface HistoryEntry {
  bytes: Uint8Array;
  refStock: Uint8Array;
  presetId: QuickRecipeId | null;
}

const MAX_HISTORY_ENTRIES = 120;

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
    entries: [{ bytes: workspace.baseBlock7102, refStock: workspace.baseBlock7102, presetId: 'as_4_5_stock' }],
    idx: 0,
  }));

  const [uiMode, setUiMode] = useState<UiMode>('simple');
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('cockpit');
  const [activeLayer, setActiveLayer] = useState<CurveLayerId>('curve14');
  const [activeMode, setActiveMode] = useState<DriveSelectMode>(2); // Dynamic default
  const [cockpitScope, setCockpitScope] = useState<'current_mode' | 'all_modes'>('current_mode');
  const [selectedBand, setSelectedBand] = useState<number>(2); // ~40 km/h
  const [showDelta, setShowDelta] = useState<boolean>(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const lastCoalesceRef = useRef<{ key: string; at: number } | null>(null);

  const currentEntry = historyState.entries[historyState.idx];
  const currentBytes = currentEntry.bytes;
  const currentRefStock = currentEntry.refStock;
  const activePresetId = currentEntry.presetId;

  const commitBytes = useCallback(
    (
      nextBytes: Uint8Array,
      options?: {
        refStock?: Uint8Array;
        presetId?: QuickRecipeId | null;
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
        now - prevCoalesce.at < 750;
      lastCoalesceRef.current = cKey ? { key: cKey, at: now } : null;

      setHistoryState((prev) => {
        const cur = prev.entries[prev.idx];
        const nextEntry: HistoryEntry = {
          bytes: nextBytes,
          refStock: options?.refStock ?? cur.refStock,
          presetId: options?.presetId !== undefined ? options.presetId : null,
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
    [],
  );

  const parsedCurrent = useMemo(() => parse7102(currentBytes), [currentBytes]);
  const parsedStock = useMemo(() => parse7102(currentRefStock), [currentRefStock]);

  const safetyReport = useMemo(
    () => evaluateDetailedSafety(parsedCurrent, parsedStock, activeMode),
    [parsedCurrent, parsedStock, activeMode],
  );

  const diff = useMemo(
    () => diffBlocks7102(currentBytes, currentRefStock),
    [currentBytes, currentRefStock],
  );

  const chassisFeel = useMemo(() => readChassisFeel(currentBytes), [currentBytes]);

  // Detect per-Drive-Select modifications vs active OEM baseline for dot indicators in HeaderBar
  const modifiedModes = useMemo<[boolean, boolean, boolean]>(() => {
    const base = currentRefStock;
    return ([0, 1, 2] as DriveSelectMode[]).map((m) => {
      const c14Spec = B9_8W0909144_PROFILE.layers.curve14;
      const c10Spec = B9_8W0909144_PROFILE.layers.curve10;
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
  }, [currentBytes, currentRefStock]);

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

  const handleCopyDonorSingleLayer = (donorId: string, donorMode: DriveSelectMode) => {
    try {
      const donorBlock =
        donorId === 'rs_spec'
          ? applyPresetRecipe(
              workspace.baseBlock7102,
              workspace.baseBlock7102,
              'rs_stock',
              donorMode,
              'all_modes',
              { asStock7102: workspace.baseBlock7102 },
            )
          : loadStockWorkspace(donorId).baseBlock7102;
      commitBytes(
        copyModeFromDonor(currentBytes, donorBlock, activeMode, donorMode, activeLayer),
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleApplyQuickRecipe = (
    recipe: QuickRecipeId,
    scope: 'current_mode' | 'all_modes',
  ) => {
    try {
      if (recipe === 'as_4_5_stock' && scope === 'all_modes') {
        commitBytes(new Uint8Array(workspace.baseBlock7102), {
          refStock: workspace.baseBlock7102,
          presetId: 'as_4_5_stock',
        });
        return;
      }
      if (recipe === 'oem_stock') {
        commitBytes(new Uint8Array(currentRefStock), {
          refStock: currentRefStock,
          presetId: activePresetId,
        });
        return;
      }

      const startBytes = scope === 'all_modes' ? workspace.baseBlock7102 : currentBytes;
      const next = applyPresetRecipe(
        startBytes,
        workspace.baseBlock7102,
        recipe,
        activeMode,
        scope,
        {
          asStock7102: workspace.baseBlock7102,
        },
      );
      commitBytes(next, { refStock: workspace.baseBlock7102, presetId: recipe });
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    }
  };

  const handleExport = (format: ExportFormat, customTag: string, allowUnsafe = false) => {
    try {
      if (safetyReport.overall.severity === 'danger' && !allowUnsafe) {
        setErrorMsg('Unsafe calibration detected (danger). Resolve highlighted issues or explicitly confirm override in Export.');
        return;
      }
      const artifact = exportEditedArtifact(workspace, currentBytes, format, customTag);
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
          setHistoryState((prev) => ({ ...prev, idx: Math.max(0, prev.idx - 1) }));
          setErrorMsg(null);
        }}
        onRedo={() => {
          setHistoryState((prev) => ({
            ...prev,
            idx: Math.min(prev.entries.length - 1, prev.idx + 1),
          }));
          setErrorMsg(null);
        }}
        onResetAll={() =>
          commitBytes(new Uint8Array(currentRefStock), {
            refStock: currentRefStock,
            presetId: activePresetId,
          })
        }
      />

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

      <main className="mx-auto grid max-w-[1640px] grid-cols-1 gap-4 p-4 lg:grid-cols-[1fr_310px]">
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
                  coalesceKey: 'master_chassis',
                })
              }
              onChangeChassisAxis={(axis: ChassisAxisId, score: number) =>
                commitBytes(applyChassisFeelAxis(currentBytes, axis, score), {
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
                commitBytes(copyModeReturnSlot(withMaps, activeMode, sourceMode));
              }}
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
              modeEditedRows={modeEditedRows}
              modeStockRows={modeStockRows}
              onChangeLayer={setActiveLayer}
              onSelectBand={setSelectedBand}
              onToggleDelta={setShowDelta}
              onCellChange={(rowIdx, pIdx, val) =>
                commitBytes(writeCurveCellY(currentBytes, activeLayer, rowIdx, pIdx, val))
              }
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
              onCopyDonorLayer={handleCopyDonorSingleLayer}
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

        {/* Pinned Right Export & Live Feel Dock */}
        <ExportDock
          uiMode={uiMode}
          activeMode={activeMode}
          chassisFeel={chassisFeel}
          safetyReport={safetyReport}
          diff={diff}
          modifiedModes={modifiedModes}
          onExport={handleExport}
        />
      </main>
    </div>
  );
}

export default App;
