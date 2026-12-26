export type DriveSelectMode = 0 | 1 | 2;

export const DRIVE_SELECT_LABELS: Record<DriveSelectMode, string> = {
  0: 'Comfort',
  1: 'Auto',
  2: 'Dynamic',
};

export type CurveLayerId = 'curve14' | 'curve10';

export interface CurveTableSpec {
  id: CurveLayerId;
  name: string;
  subtitle: string;
  tableOffset: number;
  strideBytes: number;
  pointCount: 10 | 14;
  speedBands: number;
  modeCount: number;
  speedAxisOffset: number;
  gainByteOffset: number;
  maxRecommendedY: number;
  hardMaxY: number;
}

export interface PlatformProfile {
  id: string;
  name: string;
  ecuFamily: string;
  blockSize: number;
  trailerOffset: number;
  compatibleSw: string[];
  incompatibleSwWarnings: Record<string, string>;
  layers: Record<CurveLayerId, CurveTableSpec>;
  asilFloatOffsets: {
    diffThreshold: number;
    maxTorqueLimit: number;
    monitorTableStart: number;
  };
}

export interface CurveRow {
  rowIndex: number;
  speedBand: number;
  mode: DriveSelectMode;
  speedKmh: number;
  offset: number;
  count: number;
  x: number[];
  y: number[];
  pad: number;
}

export interface Parsed7102 {
  bytes: Uint8Array;
  datasetIdHex: string;
  schemaHex: string;
  trailerCrcStored: number;
  trailerCrcComputed: number;
  trailerCrcValid: boolean;
  curve14: CurveRow[];
  curve10: CurveRow[];
  curve14SpeedsKmh: number[];
  curve10SpeedsKmh: number[];
  modeGains: {
    curve10: [number, number, number];
    curve14: [number, number, number];
  };
  asilParams: {
    diffThresholdNm: number;
    maxLimitNm: number;
  };
}

export type SwCompatibilityStatus = 'compatible' | 'upgrade_required' | 'incompatible' | 'unknown';

export interface SwCompatibilityReport {
  status: SwCompatibilityStatus;
  title: string;
  details: string;
}

export interface AsilSafetyWarning {
  severity: 'ok' | 'warn' | 'danger';
  message: string;
  maxDeltaPct: number;
  maxCellQ10: number;
}

export interface ModeChassisReturnState {
  mode: DriveSelectMode;
  /** -100 (Rolls-Royce strong smooth centering) .. 0 (OEM) .. +100 (Track natural caster) */
  returnStrengthScore: number;
  /** -100 (Cruiser creamy attack) .. 0 (OEM) .. +100 (Track/RS5 fast snap) */
  returnAttackScore: number;
  /** Raw hardware telemetry straight from 7102 */
  returnAttackGain: number; // 0x01E2 + mode*2
  returnStrengthGain: number; // 0x01E8 + mode*2
  returnSpeedPeakQ10: number; // tail Y of 0x0B68 / 0x0B94 / 0x0BC0
}

export interface ChassisFeelState {
  /** -100 (Rolls-Royce Cruiser) .. 0 (OEM Comfort) .. +100 (Track Sport) */
  masterScore: number;
  /** -100 (heavy smoothing / isolated potholes) .. +100 (crisp un-filtered bumps) */
  roadFilterScore: number;
  /** -100 (high hydraulic viscosity) .. +100 (minimal masking / raw tire scrub) */
  speedDampingScore: number;
  /** -100 (cushioned sharp jerks) .. +100 (instant transient turn-in) */
  rateDampingScore: number;
  /** -100 (strong limousine self-centering) .. +100 (natural caster trail, low motor return) */
  activeReturnScore: number;
  /** Raw hardware telemetry read straight from 7102 */
  lpfMovingQ8: number;
  lpfAsilSyncValid: boolean;
  speedDampingMidQ10: number;
  rateDampingMidQ10: number;
  activeReturnLowQ10: number;
  /** Per-Drive-Select (Comfort / Auto / Dynamic) sub_3E428 return parameters */
  modeReturns: [ModeChassisReturnState, ModeChassisReturnState, ModeChassisReturnState];
}

export interface BlockDiffSummary {
  totalChangedBytes: number;
  curve14ChangedCells: number;
  curve10ChangedCells: number;
  gainsChanged: number;
  chassisChangedBytes: number;
  otherOffsets: number[];
}

export type ExportFormat = 'odis_zip';

export type OdisChassisTarget = 'standard' | 'rs5';
