import { unzlibSync } from 'fflate';
import { MASTER_BASE_7102_ZLIB_B64, OEM_XOR_RS5_0848_ZLIB_B64 } from '../assets/stock/stockPackages';
import { B9_8W0909144_PROFILE } from './catalog/b9_8w0909144';
import {
  applyChassisFeelAxis,
  applyModeReturnAxis,
  CHASSIS_OFFSETS,
  resetChassisFeelFromBase,
} from './chassisFeel';
import { base64ToBytes, interpPiecewiseLinear, readU16LE, withRecalculatedTrailerCrc32, writeU16LE } from './crc32';
import { writeModeGain } from './mapCodec';
import { applyTorqueSpeedMatrix, copyModeFromDonor, type ColumnFactorSpec } from './transforms';
import type { DriveSelectMode } from './types';

export type QuickRecipeId =
  | 'as_4_5_stock'
  | 'rs_stock'
  | 'feather_silk'
  | 'alpine_light'
  | 'gt_comfort'
  | 'nordic_grip'
  | 'porsche_911'
  | 'hydraulic_classic'
  | 'rolls_royce'
  | 'rally_quick'
  | 'track_sport'
  | 'rs_pp'
  | 'split_ds'
  | 'oem_stock';

export type PresetIntensity = 'mild' | 'moderate' | 'strong' | 'intense' | 'extreme';

export interface CustomPresetMeta {
  id: QuickRecipeId;
  name: string;
  desc: string;
  intensity: PresetIntensity;
}

export const CUSTOM_PRESET_LIST: CustomPresetMeta[] = [
  {
    id: 'alpine_light',
    name: 'Alpine A110 Featherlight',
    desc: 'Light effortless +18% city assist, near-zero friction damping & lively steering-rate response',
    intensity: 'mild',
  },
  {
    id: 'feather_silk',
    name: 'Feather Silk (Valet Luxury)',
    desc: 'Ultra-light +20% parking that stays calm & light (+0..+3%) on highway with max pothole isolation',
    intensity: 'moderate',
  },
  {
    id: 'gt_comfort',
    name: 'GT Autobahn Cruiser',
    desc: 'Near-stock in town, locked -19% Autobahn center poise, smoothed expansion joints & crisp evasive rate',
    intensity: 'moderate',
  },
  {
    id: 'nordic_grip',
    name: 'Nordic Grip-Reader (Snow / Ice)',
    desc: 'Firm direct center (-18%) to telegraph tire slip, lighter loaded lock (+8%) & minimal synthetic motor return',
    intensity: 'strong',
  },
  {
    id: 'porsche_911',
    name: 'Porsche 911 Balanced',
    desc: 'Stock-easy parking, crisp road center building linearly to -19% in fast corners, live tire grain & exit caster',
    intensity: 'strong',
  },
  {
    id: 'hydraulic_classic',
    name: 'Hydraulic Classic',
    desc: 'Even mechanical weight (-8% park to -17% highway), viscous fluid resistance & slow natural self-centering',
    intensity: 'strong',
  },
  {
    id: 'rolls_royce',
    name: 'Rolls-Royce Limousine',
    desc: '1-finger parking (+22%), calm -18% highway center easing into sweepers (-10%), max isolation & zero-snap return',
    intensity: 'intense',
  },
  {
    id: 'rally_quick',
    name: 'Rally Stage Quick-Hands',
    desc: 'Heavy pothole/kickback filtering (-70) paired with zero drag damping (+100), light mid-lock & fastest snap attack',
    intensity: 'intense',
  },
  {
    id: 'track_sport',
    name: 'Track Motorsport',
    desc: 'Heaviest standard-corridor load (-21%), raw 0.88 LPF tarmac feedback, minimum damping & full natural caster',
    intensity: 'extreme',
  },
  {
    id: 'rs_pp',
    name: 'RS++ Track Monster (-48%)',
    desc: 'Heavy mechanical feel everywhere: lighter Comfort (-22%), brutal -48% effective weight, sharp tarmac feedback & max caster in Dynamic',
    intensity: 'extreme',
  },
  {
    id: 'split_ds',
    name: 'Rolls Barge (C) ↔ Track Monster (D)',
    desc: 'Comfort = plush Rolls barge (+21% 1-finger park / -15% hwy, calm return); Auto = heavy daily (-17%..-26%); Dynamic = -48% raw Track Monster',
    intensity: 'extreme',
  },
];

interface ModeCalibrationSpec {
  c14Bands: number[];
  c14TorqueCols: ColumnFactorSpec;
  c10Bands: number[];
  c10VelCols: ColumnFactorSpec;
  c14Gain: number;
  c10Gain: number;
  returnStrength: number;
  returnAttack: number;
}

interface ChassisCalibrationSpec {
  roadFilter: number;
  speedDamping: number;
  rateDamping: number;
  activeReturn: number;
}

interface RecipeCalibration {
  chassis: ChassisCalibrationSpec;
  perMode: (mode: DriveSelectMode) => ModeCalibrationSpec;
}

const C10_STAGGER = [4, 0, -4] as const;

type CustomRecipeKey = Exclude<QuickRecipeId, 'as_4_5_stock' | 'rs_stock' | 'oem_stock'>;

const SINGLE_MODE_SPECS: Record<Exclude<CustomRecipeKey, 'split_ds'>, RecipeCalibration> = {
  // 1. Alpine A110 Featherlight: monotone speed bands, c10 <= 5800, 0 drops, frictionless feel
  alpine_light: {
    chassis: {
      roadFilter: 35,
      speedDamping: 100,
      rateDamping: 100,
      activeReturn: 20,
    },
    perMode: (mode) => ({
      c14Bands: [1.16, 1.15, 1.14, 1.13, 1.11, 1.08, 1.06, 1.05],
      c14TorqueCols: [1.0, 1.02, 1.02, 1.02, 1.01, 1.0, 0.99, 0.98, 0.96, 0.94, 0.91, 0.89, 0.88, 0.88],
      c10Bands: [1.0, 1.09, 1.09, 1.08, 1.07, 1.05, 1.03, 1.0],
      c10VelCols: [1.0, 1.04, 1.04, 1.04, 1.03, 1.02, 1.0, 0.98, 0.95, 0.95],
      c14Gain: 128,
      c10Gain: 128 + C10_STAGGER[mode],
      returnStrength: 20,
      returnAttack: 60,
    }),
  },

  // 2. Feather Silk (Valet Luxury): light at park AND light/calm on highway, max bump isolation
  feather_silk: {
    chassis: {
      roadFilter: -100,
      speedDamping: -100,
      rateDamping: -60,
      activeReturn: -70,
    },
    perMode: (mode) => ({
      c14Bands: [1.17, 1.17, 1.14, 1.09, 1.05, 1.02, 1.0, 0.98],
      c14TorqueCols: {
        park: [1.0, 1.01, 1.01, 1.01, 1.01, 1.01, 1.0, 0.99, 0.97, 0.95, 0.92, 0.9, 0.88, 0.88],
        mid: [1.0, 1.0, 1.0, 1.01, 1.02, 1.02, 1.02, 1.02, 1.01, 1.0, 0.98, 0.96, 0.94, 0.94],
        high: [1.0, 0.99, 0.99, 1.0, 1.01, 1.02, 1.03, 1.03, 1.03, 1.02, 1.02, 1.01, 1.0, 1.0],
      },
      c10Bands: [1.0, 1.08, 1.06, 1.04, 1.01, 0.98, 0.94, 0.91],
      c10VelCols: [1.0, 0.96, 0.96, 0.97, 0.99, 1.0, 1.0, 1.0, 0.96, 0.96],
      c14Gain: 132,
      c10Gain: 124 + C10_STAGGER[mode],
      returnStrength: -70,
      returnAttack: -60,
    }),
  },

  // 3. GT Autobahn Cruiser: smoothed 15-68 km/h transition, iron center at speed, quick rate evasion
  gt_comfort: {
    chassis: {
      roadFilter: -30,
      speedDamping: -100,
      rateDamping: 10,
      activeReturn: -10,
    },
    perMode: (mode) => ({
      c14Bands: [1.05, 1.03, 0.99, 0.94, 0.89, 0.84, 0.83, 0.82],
      c14TorqueCols: {
        park: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.99, 0.98, 0.98],
        mid: [1.0, 0.97, 0.97, 0.98, 0.99, 1.0, 1.01, 1.01, 1.01, 1.01, 1.0, 1.0, 1.0, 1.0],
        high: [1.0, 0.96, 0.96, 0.97, 0.99, 1.01, 1.03, 1.04, 1.04, 1.04, 1.04, 1.03, 1.03, 1.03],
      },
      c10Bands: [1.0, 1.02, 1.0, 0.97, 0.94, 0.91, 0.88, 0.86],
      c10VelCols: [1.0, 0.95, 0.95, 0.96, 0.97, 1.0, 1.0, 1.0, 1.0, 1.0],
      c14Gain: 128,
      c10Gain: 122 + C10_STAGGER[mode],
      returnStrength: -20,
      returnAttack: -10,
    }),
  },

  // 4. Nordic Grip-Reader (Snow / Ice): direct weighted center (inverse 911), easy outer slip, zero synthetic pull
  nordic_grip: {
    chassis: {
      roadFilter: 50,
      speedDamping: 40,
      rateDamping: -40,
      activeReturn: 100,
    },
    perMode: (mode) => ({
      c14Bands: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.98],
      c14TorqueCols: [1.0, 0.81, 0.81, 0.83, 0.89, 0.96, 1.04, 1.09, 1.1, 1.1, 1.08, 1.04, 1.0, 1.0],
      c10Bands: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
      c10VelCols: [1.0, 0.86, 0.86, 0.88, 0.93, 0.98, 1.02, 1.04, 1.0, 1.0],
      c14Gain: 128,
      c10Gain: 122 + C10_STAGGER[mode],
      returnStrength: 100,
      returnAttack: -50,
    }),
  },

  // 5. Porsche 911 Balanced: stock-effort parking, crisp road center ramping into deep corner load + live road grain
  porsche_911: {
    chassis: {
      roadFilter: 85,
      speedDamping: -20,
      rateDamping: 35,
      activeReturn: 60,
    },
    perMode: (mode) => ({
      c14Bands: [1.0, 0.99, 0.95, 0.91, 0.89, 0.88, 0.88, 0.88],
      c14TorqueCols: {
        park: [1.0, 1.02, 1.02, 1.01, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.99, 0.99, 0.99],
        mid: [1.0, 1.06, 1.05, 1.02, 0.97, 0.93, 0.91, 0.9, 0.89, 0.89, 0.89, 0.89, 0.89, 0.89],
        high: [1.0, 1.06, 1.05, 1.02, 0.97, 0.93, 0.91, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9],
      },
      c10Bands: [1.0, 1.05, 1.05, 1.04, 1.02, 1.0, 0.97, 0.95],
      c10VelCols: [1.0, 1.08, 1.07, 1.05, 1.02, 0.98, 0.95, 0.92, 0.9, 0.9],
      c14Gain: 128,
      c10Gain: 124 + C10_STAGGER[mode],
      returnStrength: 50,
      returnAttack: 30,
    }),
  },

  // 6. Hydraulic Classic: even linear fluid weight from park through highway, viscous curve10, unhurried return
  hydraulic_classic: {
    chassis: {
      roadFilter: 40,
      speedDamping: -60,
      rateDamping: -50,
      activeReturn: 80,
    },
    perMode: (mode) => ({
      c14Bands: [0.92, 0.9, 0.88, 0.86, 0.85, 0.84, 0.835, 0.83],
      c14TorqueCols: [1.0, 0.96, 0.96, 0.96, 0.97, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
      c10Bands: [1.0, 0.91, 0.89, 0.88, 0.87, 0.86, 0.85, 0.84],
      c10VelCols: [1.0, 0.97, 0.97, 0.98, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
      c14Gain: 128,
      c10Gain: 120 + C10_STAGGER[mode],
      returnStrength: 70,
      returnAttack: -40,
    }),
  },

  // 7. Rolls-Royce Limousine v2: zone columns unlock +22% 1-finger park + calm -18% hwy center easing to -10% in sweepers
  rolls_royce: {
    chassis: {
      roadFilter: -100,
      speedDamping: -100,
      rateDamping: -100,
      activeReturn: -100,
    },
    perMode: (mode) => ({
      c14Bands: [1.18, 1.16, 1.07, 0.97, 0.9, 0.85, 0.83, 0.82],
      c14TorqueCols: {
        park: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.97, 0.95, 0.92, 0.9, 0.9],
        mid: [1.0, 0.97, 0.97, 0.98, 1.0, 1.02, 1.03, 1.03, 1.03, 1.03, 1.02, 1.01, 1.0, 1.0],
        high: [1.0, 0.98, 0.98, 0.99, 1.01, 1.04, 1.07, 1.08, 1.09, 1.09, 1.09, 1.09, 1.09, 1.09],
      },
      c10Bands: [1.0, 1.09, 1.05, 0.98, 0.92, 0.88, 0.85, 0.84],
      c10VelCols: [1.0, 0.95, 0.95, 0.96, 0.98, 1.0, 1.0, 1.0, 0.98, 0.98],
      c14Gain: 132,
      c10Gain: 124 + C10_STAGGER[mode],
      returnStrength: -100,
      returnAttack: -100,
    }),
  },

  // 8. Rally Stage Quick-Hands: heavy pothole filter (-70) + frictionless fast hands (+100) + fastest snap return
  rally_quick: {
    chassis: {
      roadFilter: -70,
      speedDamping: 60,
      rateDamping: 100,
      activeReturn: 100,
    },
    perMode: (mode) => ({
      c14Bands: [1.1, 1.12, 1.11, 1.07, 1.01, 0.95, 0.91, 0.89],
      c14TorqueCols: [1.0, 0.97, 0.97, 0.98, 1.0, 1.03, 1.06, 1.07, 1.07, 1.05, 1.01, 0.96, 0.92, 0.92],
      c10Bands: [1.0, 1.07, 1.07, 1.06, 1.04, 1.0, 0.95, 0.92],
      c10VelCols: [1.0, 0.98, 0.98, 1.0, 1.02, 1.04, 1.05, 1.03, 0.96, 0.96],
      c14Gain: 128,
      c10Gain: 128 + C10_STAGGER[mode],
      returnStrength: 40,
      returnAttack: 100,
    }),
  },

  // 9. Track Motorsport: heaviest cornering load, raw 0.88 LPF tarmac feel, minimum damping, max caster
  track_sport: {
    chassis: {
      roadFilter: 100,
      speedDamping: 100,
      rateDamping: 100,
      activeReturn: 100,
    },
    perMode: (mode) => ({
      c14Bands: [0.91, 0.89, 0.86, 0.84, 0.84, 0.84, 0.84, 0.84],
      c14TorqueCols: [1.0, 1.0, 1.0, 0.99, 0.98, 0.98, 0.98, 0.98, 0.98, 0.98, 0.98, 0.98, 0.98, 0.98],
      c10Bands: [1.0, 1.04, 1.04, 1.03, 1.01, 0.98, 0.95, 0.92],
      c10VelCols: [1.0, 1.07, 1.06, 1.04, 1.02, 1.0, 0.98, 0.96, 0.94, 0.94],
      c14Gain: 124,
      c10Gain: 126 + Math.round(C10_STAGGER[mode] / 2), // [128, 126, 124]
      returnStrength: 100,
      returnAttack: 100,
    }),
  },

  // 10. RS++ Track Monster: heavy everywhere with sharper mechanical chassis and extra Track bite in Dynamic
  rs_pp: {
    chassis: {
      roadFilter: 55,
      speedDamping: -15,
      rateDamping: 35,
      activeReturn: 80,
    },
    perMode: (mode) => {
      if (mode === 0) {
        // Comfort: heavy luxury cruiser (-20% park, -28% hwy) with supportive return
        return {
          c14Bands: [0.84, 0.82, 0.79, 0.77, 0.75, 0.74, 0.74, 0.74],
          c14TorqueCols: [1.0, 0.94, 0.95, 0.96, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          c10Bands: [1.0, 0.84, 0.82, 0.8, 0.79, 0.78, 0.78, 0.78],
          c10VelCols: [1.0, 0.96, 0.96, 0.97, 0.98, 1.0, 1.0, 1.0, 1.0, 1.0],
          c14Gain: 120,
          c10Gain: 122,
          returnStrength: -25,
          returnAttack: -20,
        };
      }
      if (mode === 1) {
        // Auto: strong heavy sport (-33%..-38%)
        return {
          c14Bands: [0.78, 0.76, 0.73, 0.71, 0.7, 0.69, 0.69, 0.69],
          c14TorqueCols: [1.0, 0.92, 0.93, 0.94, 0.96, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          c10Bands: [1.0, 0.75, 0.73, 0.71, 0.7, 0.69, 0.69, 0.69],
          c10VelCols: [1.0, 0.96, 0.96, 0.97, 0.98, 1.0, 1.0, 1.0, 1.0, 1.0],
          c14Gain: 112,
          c10Gain: 114,
          returnStrength: 45,
          returnAttack: 40,
        };
      }
      // Dynamic: full -48% effective Track Monster
      return {
        c14Bands: [0.72, 0.7, 0.67, 0.65, 0.64, 0.63, 0.63, 0.63],
        c14TorqueCols: {
          park: [1.0, 0.92, 0.92, 0.94, 0.96, 0.98, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          mid: [1.0, 0.93, 0.94, 0.95, 0.97, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          high: [1.0, 0.97, 0.97, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
        },
        c10Bands: [1.0, 0.69, 0.67, 0.66, 0.65, 0.64, 0.64, 0.64],
        c10VelCols: [1.0, 0.96, 0.96, 0.97, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0],
        c14Gain: 108,
        c10Gain: 108,
        returnStrength: 100,
        returnAttack: 100,
      };
    },
  },
};

const RECIPE_CALIBRATIONS: Record<CustomRecipeKey, RecipeCalibration> = {
  ...SINGLE_MODE_SPECS,
  // 11. Rolls Barge (Comfort) <-> Heavy Auto <-> -48% Max Track Monster (Dynamic)
  split_ds: {
    chassis: {
      roadFilter: 45,
      speedDamping: 45,
      rateDamping: 60,
      activeReturn: 50,
    },
    perMode: (mode) => {
      if (mode === 0) {
        // Comfort: true 1-finger Rolls-Royce barge (+21% park down to +9.5% @3-4Nm, -15% highway center, calm return without extra center spring)
        return {
          c14Bands: [1.18, 1.16, 1.07, 0.97, 0.9, 0.85, 0.83, 0.82],
          c14TorqueCols: {
            park: [1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.99, 0.97, 0.95, 0.92, 0.9, 0.9],
            mid: [1.0, 0.97, 0.97, 0.98, 1.0, 1.02, 1.03, 1.03, 1.03, 1.03, 1.02, 1.01, 1.0, 1.0],
            high: [1.0, 0.98, 0.98, 0.99, 1.01, 1.04, 1.07, 1.08, 1.09, 1.09, 1.09, 1.09, 1.09, 1.09],
          },
          c10Bands: [1.0, 1.1, 1.06, 1.0, 0.95, 0.91, 0.88, 0.86],
          c10VelCols: [1.0, 0.96, 0.96, 0.97, 0.98, 1.0, 1.0, 1.0, 0.98, 0.98],
          c14Gain: 132,
          c10Gain: 128,
          returnStrength: -20,
          returnAttack: -100,
        };
      }
      if (mode === 1) {
        // Auto: Heavy Sport Touring (-17% park, -26% hwy)
        return {
          c14Bands: [0.9, 0.88, 0.85, 0.83, 0.81, 0.8, 0.8, 0.8],
          c14TorqueCols: [1.0, 0.98, 0.98, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          c10Bands: [1.0, 0.92, 0.9, 0.88, 0.86, 0.85, 0.84, 0.84],
          c10VelCols: [1.0, 0.98, 0.98, 0.99, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0],
          c14Gain: 118,
          c10Gain: 118,
          returnStrength: 35,
          returnAttack: 30,
        };
      }
      // Dynamic: Max Track Monster (-48% effective weight, full raw caster)
      return SINGLE_MODE_SPECS.rs_pp.perMode(2);
    },
  },
};

/**
 * Factory A4 / S4 / A5 / S5 Stock (`as_4_5_stock`) curve14 & curve10 Y tables (24 rows per layer),
 * applied onto the blank ZDC boilerplate just like `rs_stock` and custom presets.
 */
const AS_STOCK_SPEC = {
  curve14: [
    [0, 74, 156, 254, 410, 677, 1024, 1548, 2187, 2922, 3773, 4813, 5632, 5632],
    [0, 60, 133, 225, 374, 625, 1020, 1585, 2370, 3467, 4444, 5120, 5632, 5632],
    [0, 61, 165, 324, 577, 908, 1374, 1990, 2692, 3613, 4574, 5274, 5632, 5632],
    [0, 53, 92, 164, 288, 478, 720, 1017, 1358, 1736, 2239, 2918, 3955, 5632],
    [0, 48, 92, 173, 284, 446, 670, 956, 1293, 1767, 2309, 3003, 3884, 5632],
    [0, 42, 109, 234, 409, 628, 899, 1199, 1499, 1819, 2169, 2534, 3380, 5632],
    [0, 49, 94, 160, 276, 465, 743, 1127, 1608, 2153, 2813, 3564, 4516, 5632],
    [0, 45, 71, 110, 169, 267, 415, 633, 929, 1323, 1828, 2560, 3994, 5632],
    [0, 39, 74, 118, 201, 325, 519, 791, 1202, 1765, 2556, 3547, 4650, 5632],
    [0, 45, 76, 128, 213, 350, 563, 845, 1226, 1710, 2285, 3049, 4003, 5632],
    [0, 41, 65, 100, 156, 243, 383, 590, 896, 1326, 1869, 2670, 3778, 5120],
    [0, 36, 59, 97, 161, 258, 405, 599, 865, 1198, 1635, 2269, 3107, 4608],
    [0, 39, 62, 95, 151, 244, 379, 564, 819, 1155, 1603, 2202, 3021, 4608],
    [0, 35, 54, 80, 126, 201, 320, 500, 756, 1118, 1587, 2202, 2918, 4198],
    [0, 32, 49, 74, 114, 173, 262, 397, 589, 871, 1243, 1746, 2510, 3789],
    [0, 34, 52, 76, 112, 168, 259, 394, 581, 837, 1200, 1702, 2446, 3994],
    [0, 31, 44, 62, 91, 140, 227, 361, 573, 870, 1247, 1725, 2375, 3635],
    [0, 29, 41, 61, 92, 142, 222, 341, 502, 724, 1039, 1485, 2109, 3277],
    [0, 30, 44, 65, 94, 140, 207, 307, 456, 671, 958, 1373, 2068, 3410],
    [0, 26, 38, 57, 87, 132, 205, 307, 451, 643, 923, 1352, 2048, 3123],
    [0, 25, 35, 50, 76, 120, 187, 288, 429, 625, 922, 1341, 1925, 2867],
    [0, 25, 37, 54, 79, 113, 158, 215, 289, 386, 538, 782, 1249, 2458],
    [0, 22, 32, 47, 69, 102, 146, 205, 283, 378, 515, 767, 1260, 2273],
    [0, 21, 30, 45, 64, 94, 135, 187, 245, 330, 453, 685, 1126, 2150],
  ] as readonly (readonly number[])[],
  curve10: [
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    [0, 320, 688, 1104, 1680, 2576, 3682, 4760, 5600, 5600],
    [0, 288, 544, 920, 1280, 1920, 2880, 4040, 5600, 5600],
    [0, 256, 600, 1009, 1521, 2128, 3040, 4000, 5600, 5600],
    [0, 264, 628, 968, 1340, 1848, 2656, 3800, 5280, 5600],
    [0, 240, 480, 792, 1160, 1672, 2464, 3640, 5200, 5600],
    [0, 216, 528, 872, 1256, 1712, 2440, 3480, 5120, 5600],
    [0, 220, 480, 796, 1260, 1800, 2504, 3056, 3720, 4720],
    [0, 196, 432, 764, 1164, 1680, 2320, 2928, 3520, 4480],
    [0, 176, 392, 664, 1032, 1448, 2104, 2664, 3320, 4240],
    [0, 192, 412, 672, 1024, 1456, 1968, 2400, 2720, 3200],
    [0, 172, 356, 620, 944, 1328, 1816, 2176, 2496, 3000],
    [0, 152, 344, 576, 860, 1216, 1680, 2000, 2280, 2800],
    [0, 168, 324, 496, 720, 1024, 1424, 1720, 1960, 2320],
    [0, 156, 301, 465, 680, 976, 1344, 1600, 1800, 2200],
    [0, 140, 280, 428, 616, 888, 1220, 1456, 1680, 2064],
    [0, 168, 300, 428, 564, 720, 868, 992, 1120, 1560],
    [0, 152, 284, 420, 552, 680, 812, 916, 1056, 1504],
    [0, 148, 268, 410, 536, 660, 780, 884, 976, 1400],
    [0, 180, 296, 364, 416, 464, 496, 536, 592, 880],
    [0, 168, 280, 348, 396, 428, 452, 476, 560, 800],
    [0, 156, 268, 336, 380, 416, 441, 470, 520, 720],
  ] as readonly (readonly number[])[],
};

/** Writes `AS_STOCK_SPEC` curve14 & curve10 Y cells onto the blank ZDC boilerplate. */
export function hydrateAsStockFromBoilerplate(
  boilerplateBytes: Uint8Array,
  modes: DriveSelectMode[] = [0, 1, 2],
): Uint8Array {
  const out = new Uint8Array(boilerplateBytes);
  const modeSet = new Set<number>(modes);
  const c14 = B9_8W0909144_PROFILE.layers.curve14;
  const c10 = B9_8W0909144_PROFILE.layers.curve10;

  for (let r = 0; r < AS_STOCK_SPEC.curve14.length; r++) {
    if (!modeSet.has(r % c14.modeCount)) continue;
    const yBase = c14.tableOffset + r * c14.strideBytes + 2 + c14.pointCount * 2;
    const row = AS_STOCK_SPEC.curve14[r];
    for (let p = 0; p < c14.pointCount; p++) {
      writeU16LE(out, yBase + p * 2, row[p]);
    }
  }

  for (let r = 0; r < AS_STOCK_SPEC.curve10.length; r++) {
    if (!modeSet.has(r % c10.modeCount)) continue;
    const yBase = c10.tableOffset + r * c10.strideBytes + 2 + c10.pointCount * 2;
    const row = AS_STOCK_SPEC.curve10[r];
    for (let p = 0; p < c10.pointCount; p++) {
      writeU16LE(out, yBase + p * 2, row[p]);
    }
  }

  return withRecalculatedTrailerCrc32(out);
}

function resolveAsStockBaseline(candidate: Uint8Array): Uint8Array {
  const c14 = B9_8W0909144_PROFILE.layers.curve14;
  for (let p = 0; p < c14.pointCount; p++) {
    const yOff = c14.tableOffset + 2 + c14.pointCount * 2 + p * 2;
    if (readU16LE(candidate, yOff) !== 0) {
      return candidate;
    }
  }
  return hydrateAsStockFromBoilerplate(candidate);
}

let cachedCanonicalRs5_0848: Uint8Array | null = null;

function getCanonicalRs5_0848(): Uint8Array {
  if (!cachedCanonicalRs5_0848) {
    const canonicalAsStock = hydrateAsStockFromBoilerplate(
      unzlibSync(base64ToBytes(MASTER_BASE_7102_ZLIB_B64)),
    );
    const xorBytes = unzlibSync(base64ToBytes(OEM_XOR_RS5_0848_ZLIB_B64));
    if (xorBytes.length !== canonicalAsStock.length) {
      throw new Error('Corrupt OEM RS5 0848 XOR delta length');
    }
    const out = new Uint8Array(canonicalAsStock.length);
    for (let i = 0; i < canonicalAsStock.length; i++) {
      out[i] = canonicalAsStock[i] ^ xorBytes[i];
    }
    cachedCanonicalRs5_0848 = withRecalculatedTrailerCrc32(out);
  }
  return new Uint8Array(cachedCanonicalRs5_0848);
}

/**
 * Copies curve14/curve10 records, gains, and return tables for one mode; when `resampleC10Speed`
 * is true (Current DS mode onto an 0853 host), resamples curve10 onto the target's speed grid.
 */
function copyFullModeWithAxes(
  targetBytes: Uint8Array,
  donorBytes: Uint8Array,
  mode: DriveSelectMode,
  resampleC10Speed = false,
): Uint8Array {
  const out = new Uint8Array(targetBytes);
  const c14Spec = B9_8W0909144_PROFILE.layers.curve14;
  for (let band = 0; band < c14Spec.speedBands; band++) {
    const off = c14Spec.tableOffset + (band * c14Spec.modeCount + mode) * c14Spec.strideBytes;
    out.set(donorBytes.subarray(off, off + c14Spec.strideBytes), off);
  }
  out[c14Spec.gainByteOffset + mode] = donorBytes[c14Spec.gainByteOffset + mode];

  const c10Spec = B9_8W0909144_PROFILE.layers.curve10;
  if (!resampleC10Speed) {
    for (let band = 0; band < c10Spec.speedBands; band++) {
      const off = c10Spec.tableOffset + (band * c10Spec.modeCount + mode) * c10Spec.strideBytes;
      out.set(donorBytes.subarray(off, off + c10Spec.strideBytes), off);
    }
  } else {
    const donorSpds = Array.from(
      { length: c10Spec.speedBands },
      (_, b) => readU16LE(donorBytes, c10Spec.tableOffset - 16 + b * 2) / 64,
    );
    const targetSpds = Array.from(
      { length: c10Spec.speedBands },
      (_, b) => readU16LE(targetBytes, c10Spec.tableOffset - 16 + b * 2) / 64,
    );
    for (let band = 0; band < c10Spec.speedBands; band++) {
      const tSpd = targetSpds[band];
      let loB = 0;
      let hiB = c10Spec.speedBands - 1;
      for (let b = 0; b < c10Spec.speedBands; b++) {
        if (donorSpds[b] <= tSpd) loB = b;
        if (donorSpds[b] >= tSpd) {
          hiB = b;
          break;
        }
      }
      const loOff = c10Spec.tableOffset + (loB * c10Spec.modeCount + mode) * c10Spec.strideBytes;
      const hiOff = c10Spec.tableOffset + (hiB * c10Spec.modeCount + mode) * c10Spec.strideBytes;
      const dstOff = c10Spec.tableOffset + (band * c10Spec.modeCount + mode) * c10Spec.strideBytes;
      const span = donorSpds[hiB] - donorSpds[loB];
      const frac = span > 0 ? (tSpd - donorSpds[loB]) / span : 0;

      // Copy X breakpoints from bracketing donor band (same above band 0; interpolate Y across speed)
      const refOff = frac < 0.5 ? loOff : hiOff;
      out.set(donorBytes.subarray(refOff, refOff + 2 + c10Spec.pointCount * 2), dstOff);
      const loX = Array.from({ length: c10Spec.pointCount }, (_, p) => readU16LE(donorBytes, loOff + 2 + p * 2));
      const loY = Array.from({ length: c10Spec.pointCount }, (_, p) => readU16LE(donorBytes, loOff + 2 + c10Spec.pointCount * 2 + p * 2));
      const hiX = Array.from({ length: c10Spec.pointCount }, (_, p) => readU16LE(donorBytes, hiOff + 2 + p * 2));
      const hiY = Array.from({ length: c10Spec.pointCount }, (_, p) => readU16LE(donorBytes, hiOff + 2 + c10Spec.pointCount * 2 + p * 2));
      for (let p = 0; p < c10Spec.pointCount; p++) {
        const xVal = readU16LE(out, dstOff + 2 + p * 2);
        const y0 = interpPiecewiseLinear(loX, loY, xVal);
        const y1 = loB === hiB ? y0 : interpPiecewiseLinear(hiX, hiY, xVal);
        writeU16LE(out, dstOff + 2 + c10Spec.pointCount * 2 + p * 2, Math.round(y0 + (y1 - y0) * frac));
      }
    }
  }
  out[c10Spec.gainByteOffset + mode] = donorBytes[c10Spec.gainByteOffset + mode];

  const attOff = CHASSIS_OFFSETS.returnAttackModeStart + mode * 2;
  const strOff = CHASSIS_OFFSETS.returnStrengthModeStart + mode * 2;
  const curveOff = CHASSIS_OFFSETS.returnModeCurveStart + mode * 0x2c;
  const angOff = 0x0bec + mode * 0x40;
  const drvOff = 0x0cac + mode * 0x40;
  out.set(donorBytes.subarray(attOff, attOff + 2), attOff);
  out.set(donorBytes.subarray(strOff, strOff + 2), strOff);
  out.set(donorBytes.subarray(curveOff, curveOff + 0x2c), curveOff);
  out.set(donorBytes.subarray(angOff, angOff + 62), angOff);
  out.set(donorBytes.subarray(drvOff, drvOff + 62), drvOff);
  return withRecalculatedTrailerCrc32(out);
}

export interface PresetDonors {
  asStock7102: Uint8Array;
  rsStock7102?: Uint8Array;
}

/**
 * Applies either a stock baseline (`as_4_5_stock`, `rs_stock`, `oem_stock`)
 * or one of the 11 tuned custom steering presets onto the blank Master ZDC boilerplate.
 */
export function applyPresetRecipe(
  currentBytes: Uint8Array,
  baseStock7102: Uint8Array,
  recipe: QuickRecipeId,
  activeMode: DriveSelectMode,
  scope: 'current_mode' | 'all_modes',
  donors: PresetDonors,
): Uint8Array {
  const modes: DriveSelectMode[] = scope === 'all_modes' ? [0, 1, 2] : [activeMode];
  const asStockRef = resolveAsStockBaseline(donors.asStock7102);

  if (recipe === 'oem_stock') {
    return new Uint8Array(resolveAsStockBaseline(baseStock7102));
  }

  let next: Uint8Array = new Uint8Array(
    scope === 'all_modes' ? asStockRef : currentBytes,
  );

  if (recipe === 'as_4_5_stock') {
    for (const m of modes) {
      next = copyFullModeWithAxes(next, asStockRef, m);
    }
    if (scope === 'all_modes') {
      next = resetChassisFeelFromBase(next, asStockRef);
    }
    return next;
  }

  if (recipe === 'rs_stock') {
    const rs5Bytes = getCanonicalRs5_0848();
    if (scope === 'all_modes') {
      return rs5Bytes;
    }
    for (const m of modes) {
      next = copyFullModeWithAxes(next, rs5Bytes, m, true);
    }
    return next;
  }

  const cal = RECIPE_CALIBRATIONS[recipe];
  // Global chassis physics apply on Full / All-3-DS recipes (or Contrast Mix); single-mode edits keep global rack unchanged
  if (scope === 'all_modes' || recipe === 'split_ds') {
    next = applyChassisFeelAxis(next, 'roadFilter', cal.chassis.roadFilter);
    next = applyChassisFeelAxis(next, 'speedDamping', cal.chassis.speedDamping);
    next = applyChassisFeelAxis(next, 'rateDamping', cal.chassis.rateDamping);
    next = applyChassisFeelAxis(next, 'activeReturn', cal.chassis.activeReturn);
  }

  // Contrast Mix always writes all 3 modes distinctly; single-character recipes obey scope
  const effectiveModes: DriveSelectMode[] = recipe === 'split_ds' ? [0, 1, 2] : modes;
  for (const m of effectiveModes) {
    // Restore clean host X/Y coordinates & speed axes from asStockRef so prior RS overlays don't linger
    next = copyFullModeWithAxes(next, asStockRef, m);
    next = copyModeFromDonor(next, asStockRef, m, m, 'both');
    const mc = cal.perMode(m);
    next = applyTorqueSpeedMatrix(
      next,
      asStockRef,
      'curve14',
      m,
      mc.c14Bands,
      mc.c14TorqueCols,
    );
    next = applyTorqueSpeedMatrix(
      next,
      asStockRef,
      'curve10',
      m,
      mc.c10Bands,
      mc.c10VelCols,
    );
    next = writeModeGain(next, 'curve14', m, mc.c14Gain);
    next = writeModeGain(next, 'curve10', m, mc.c10Gain);
    next = applyModeReturnAxis(next, m, 'returnStrength', mc.returnStrength);
    next = applyModeReturnAxis(next, m, 'returnAttack', mc.returnAttack);
  }

  return next;
}
