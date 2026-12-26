import { clampSafeCurveCell } from './safetyLimits';
import type { CurveLayerId, CurveRow } from './types';

export type MatrixEditTool = 'numbers' | 'sculpt' | 'smooth' | 'ramp';
export type SmoothDir = 'torque' | 'speed' | 'both';
export type HeatmapColorMode = 'effort' | 'delta';

export interface CellBatchEdit {
  rowIndex: number;
  pointIndex: number;
  value: number;
}

export interface SculptNeighbor {
  band: number;
  pointIdx: number;
  rowIndex: number;
  weight: number;
  orig: number;
}

/** Matches J/0411 safety locks: curve14 X0 = 0 (no center pull), curve10 0 km/h = 0 (no idle shudder). */
export function isCellLocked(layerId: CurveLayerId, band: number, pointIdx: number): boolean {
  return (layerId === 'curve14' && pointIdx === 0) || (layerId === 'curve10' && band === 0);
}

/** Captures unlocked neighbors within circular radius `feather` and their radial falloff weight. */
export function buildSculptFootprint(
  rows: CurveRow[],
  centerBand: number,
  centerPoint: number,
  feather: number,
  layerId: CurveLayerId,
): SculptNeighbor[] {
  const numBands = rows.length;
  const numPoints = rows[0]?.y.length ?? 0;
  const rad = Math.max(0, Math.round(feather));
  const out: SculptNeighbor[] = [];

  for (let db = -rad; db <= rad; db++) {
    for (let dp = -rad; dp <= rad; dp++) {
      const b = centerBand + db;
      const p = centerPoint + dp;
      if (b < 0 || b >= numBands || p < 0 || p >= numPoints) continue;
      if (isCellLocked(layerId, b, p)) continue;
      const dist = Math.hypot(db, dp);
      if (rad > 0 && dist > rad + 1e-6) continue;
      const weight = dist === 0 ? 1 : Math.max(0, 1 - dist / (rad + 1));
      out.push({
        band: b,
        pointIdx: p,
        rowIndex: rows[b].rowIndex,
        weight,
        orig: rows[b].y[p],
      });
    }
  }
  return out;
}

/** Evaluates a sculpt drag delta against the captured pointer-down footprint. */
export function applySculptDelta(
  footprint: SculptNeighbor[],
  deltaY: number,
  layerId: CurveLayerId,
): CellBatchEdit[] {
  return footprint.map((n) => ({
    rowIndex: n.rowIndex,
    pointIndex: n.pointIdx,
    value: clampSafeCurveCell(layerId, n.band, n.pointIdx, Math.round(n.orig + deltaY * n.weight)),
  }));
}

/** Local spatial low-pass brush blending unlocked cells toward neighbor average along `dir`. */
export function computeSmoothBrush(
  rows: CurveRow[],
  centerBand: number,
  centerPoint: number,
  feather: number,
  strength: number,
  dir: SmoothDir,
  layerId: CurveLayerId,
): CellBatchEdit[] {
  const numBands = rows.length;
  const numPoints = rows[0]?.y.length ?? 0;
  const rad = Math.max(0, Math.round(feather));
  const clampedStrength = Math.max(0, Math.min(1, strength));
  if (clampedStrength === 0) return [];

  const avgAt = (b: number, p: number): number => {
    let sum = 0;
    let cnt = 0;
    if (dir !== 'speed') {
      if (p > 0 && !isCellLocked(layerId, b, p - 1)) {
        sum += rows[b].y[p - 1];
        cnt++;
      }
      if (p < numPoints - 1 && !isCellLocked(layerId, b, p + 1)) {
        sum += rows[b].y[p + 1];
        cnt++;
      }
    }
    if (dir !== 'torque') {
      if (b > 0 && !isCellLocked(layerId, b - 1, p)) {
        sum += rows[b - 1].y[p];
        cnt++;
      }
      if (b < numBands - 1 && !isCellLocked(layerId, b + 1, p)) {
        sum += rows[b + 1].y[p];
        cnt++;
      }
    }
    return cnt > 0 ? sum / cnt : rows[b].y[p];
  };

  const out: CellBatchEdit[] = [];
  for (let db = -rad; db <= rad; db++) {
    for (let dp = -rad; dp <= rad; dp++) {
      const b = centerBand + db;
      const p = centerPoint + dp;
      if (b < 0 || b >= numBands || p < 0 || p >= numPoints) continue;
      if (isCellLocked(layerId, b, p)) continue;
      const dist = Math.hypot(db, dp);
      if (rad > 0 && dist > rad + 1e-6) continue;
      const falloff = dist === 0 ? 1 : Math.max(0, 1 - dist / (rad + 1));
      const cur = rows[b].y[p];
      const next = Math.round(cur + clampedStrength * falloff * (avgAt(b, p) - cur));
      if (next !== cur) {
        out.push({
          rowIndex: rows[b].rowIndex,
          pointIndex: p,
          value: clampSafeCurveCell(layerId, b, p, next),
        });
      }
    }
  }
  return out;
}

/** Linear gradient across (b0,p0) -> (b1,p1) using real X breakpoints for non-uniform torque/angle axes. */
export function computeRampRect(
  rows: CurveRow[],
  b0: number,
  p0: number,
  b1: number,
  p1: number,
  layerId: CurveLayerId,
): CellBatchEdit[] {
  const db = b1 - b0;
  const dp = p1 - p0;
  if (db === 0 && dp === 0) return [];
  // Never let a locked 0 cell serve as an interpolation endpoint (avoids raising on-center assist).
  if (isCellLocked(layerId, b0, p0) || isCellLocked(layerId, b1, p1)) return [];
  const v0 = rows[b0]?.y[p0];
  const v1 = rows[b1]?.y[p1];
  if (v0 === undefined || v1 === undefined) return [];

  const x0 = rows[b0].x[p0] ?? p0;
  const x1 = rows[b1].x[p1] ?? p1;
  const dx = x1 - x0;
  const bandSpan = Math.max(1, rows.length - 1);
  const xMinAll = Math.min(rows[b0].x[0] ?? 0, rows[b1].x[0] ?? 0);
  const xMaxAll = Math.max(
    rows[b0].x[rows[b0].x.length - 1] ?? 1,
    rows[b1].x[rows[b1].x.length - 1] ?? 1,
  );
  const xSpan = Math.max(1, xMaxAll - xMinAll);

  // Normalized 2D vector when crossing bands; exact real-X ratio when staying on one band.
  const udb = db / bandSpan;
  const udx = dx / xSpan;
  const dsqNorm = udb * udb + udx * udx;

  const out: CellBatchEdit[] = [];
  const bMin = Math.min(b0, b1);
  const bMax = Math.max(b0, b1);
  const pMin = Math.min(p0, p1);
  const pMax = Math.max(p0, p1);

  for (let b = bMin; b <= bMax; b++) {
    for (let p = pMin; p <= pMax; p++) {
      if (isCellLocked(layerId, b, p)) continue;
      let t: number;
      if (db === 0) {
        t = dx !== 0 ? ((rows[b].x[p] ?? p) - x0) / dx : (p - p0) / dp;
      } else if (dsqNorm > 0) {
        const curUdb = (b - b0) / bandSpan;
        const curUdx = ((rows[b].x[p] ?? p) - x0) / xSpan;
        t = (curUdb * udb + curUdx * udx) / dsqNorm;
      } else {
        t = (b - b0) / db;
      }
      t = Math.max(0, Math.min(1, t));
      const raw = Math.round(v0 + t * (v1 - v0));
      out.push({
        rowIndex: rows[b].rowIndex,
        pointIndex: p,
        value: clampSafeCurveCell(layerId, b, p, raw),
      });
    }
  }
  return out;
}

// ── Cividis-inspired logarithmic effort palette (from mqb-evo-studio) ────────────────────────────
const CIV_STOPS = [
  [0, 32, 77],
  [37, 62, 104],
  [86, 100, 106],
  [141, 137, 91],
  [186, 175, 72],
  [255, 234, 70],
] as const;

const EFFORT_MIN = 114;

/** Maps assist Q10 value to normalized weight in [0, 1]: 1 = heavy (low boost), 0 = light (high boost). */
export function effortWeight(val: number, maxRef: number): number {
  const hi = Math.max(EFFORT_MIN + 1, maxRef);
  const span = Math.log(hi) - Math.log(EFFORT_MIN);
  return Math.min(1, Math.max(0, (Math.log(hi) - Math.log(Math.max(EFFORT_MIN, val))) / span));
}

export function cividisColor(t: number): string {
  const scaled = Math.min(1, Math.max(0, 0.1 + 0.86 * t)) * (CIV_STOPS.length - 1);
  const i = Math.floor(scaled);
  const f = scaled - i;
  const a = CIV_STOPS[i];
  const b = CIV_STOPS[Math.min(CIV_STOPS.length - 1, i + 1)];
  const r = Math.round(a[0] + (b[0] - a[0]) * f);
  const g = Math.round(a[1] + (b[1] - a[1]) * f);
  const bl = Math.round(a[2] + (b[2] - a[2]) * f);
  return `rgb(${r}, ${g}, ${bl})`;
}

/** Picks dark or light ink for guaranteed readability over `cividisColor(weight)`. */
export function effortInk(t: number): string {
  return t >= 0.48 ? '#18181b' : '#f4f4f5';
}
