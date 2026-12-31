import type { PlatformProfile, SwCompatibilityReport } from '../types';

export const B9_8W0909144_PROFILE: PlatformProfile = {
  id: 'audi_b9_zf_eps_j0411',
  name: 'Audi B9 ZF EPS (8W0 909 144 H/0410 & J/0411)',
  ecuFamily: 'EV_EPSZFAU49X',
  blockSize: 8192,
  trailerOffset: 0x1ff0,
  compatibleSw: ['0410', '0411'],
  incompatibleSwWarnings: {
    '0405':
      '8W0909144D (0405) uses the older 7102 layout (curve15 @ 0x0684, curve14 @ 0x08D0). X0411/XP484 datasets are NOT directly compatible.',
    '0407':
      '8W0909144F (0407) uses the older 7102 layout (curve15 @ 0x0684, curve14 @ 0x08D0). X0411/XP484 datasets are NOT directly compatible.',
    '0409':
      '8W0909144G (0409) has an incompatible SW ID and a -4 byte 7102 table shift (curve10 @ 0x068C, curve14 @ 0x1220). ODIS-E will reject X0411 containers and raw flashing would misalign maps. Flash FL_8W0909144J_0411 first (supported on HW 8W0909144B H08).',
    '1181':
      '8W0909144P (1181) is a newer FDS-signed generation and is incompatible with pre-FDS 7102.',
  },
  layers: {
    curve14: {
      id: 'curve14',
      name: 'Main Steering Weight (curve14)',
      subtitle:
        'Main torque assist across 8 speeds (0..250 km/h) × 3 Drive Select modes — higher = lighter steering',
      tableOffset: 0x1224,
      strideBytes: 0x3c,
      pointCount: 14,
      speedBands: 8,
      modeCount: 3,
      speedAxisOffset: 0x0318,
      gainByteOffset: 0x02ce,
      maxRecommendedY: 6200,
      hardMaxY: 7168,
    },
    curve10: {
      id: 'curve10',
      name: 'Active Return Rate (curve10)',
      subtitle:
        'Active return target rate vs steering angle (|0.1°|) across 8 speeds (0..220 km/h) × 3 Drive Select modes (0 km/h = 0)',
      tableOffset: 0x0690,
      strideBytes: 0x2c,
      pointCount: 10,
      speedBands: 8,
      modeCount: 3,
      speedAxisOffset: 0x02e8,
      gainByteOffset: 0x02cb,
      maxRecommendedY: 5800,
      hardMaxY: 8192,
    },
  },
  asilFloatOffsets: {
    diffThreshold: 0x003c,
    maxTorqueLimit: 0x0044,
    monitorTableStart: 0x0424,
  },
};

export function checkSwCompatibility(swInput: string): SwCompatibilityReport {
  const norm = swInput.trim().toUpperCase();
  if (!norm) {
    return {
      status: 'unknown',
      title: 'SW version not specified',
      details:
        'Enter your rack SW version for safety (0410 / 0411 are directly compatible; 0409 must be updated to J/0411 first).',
    };
  }

  // Extract standalone 4-digit SW tokens so substrings like "04110" or mixed "0409 / 0411" are caught accurately
  const versionTokens = [...norm.matchAll(/(?:^|[^0-9])(\d{4})(?![0-9])/g)].map((m) => m[1]);
  const uniqueVersions = [...new Set(versionTokens)];

  if (uniqueVersions.length > 1) {
    return {
      status: 'unknown',
      title: `Ambiguous SW string (${uniqueVersions.join(' / ')})`,
      details: 'Specify a single exact 4-digit SW revision (e.g. 0411 or 0410).',
    };
  }

  if (uniqueVersions.length === 1) {
    const ver = uniqueVersions[0];
    if (B9_8W0909144_PROFILE.compatibleSw.includes(ver)) {
      return {
        status: 'compatible',
        title: `Compatible (${norm})`,
        details: '7102 layout (curve14 @ 0x1224, curve10 @ 0x0690) matches H/0410 and J/0411 100%.',
      };
    }
    if (ver === '0409') {
      return {
        status: 'upgrade_required',
        title: 'Update required: 0409 → J/0411',
        details: B9_8W0909144_PROFILE.incompatibleSwWarnings['0409'],
      };
    }
    if (ver in B9_8W0909144_PROFILE.incompatibleSwWarnings) {
      return {
        status: 'incompatible',
        title: `Incompatible version (${ver})`,
        details: B9_8W0909144_PROFILE.incompatibleSwWarnings[ver],
      };
    }
    return {
      status: 'unknown',
      title: `Unverified SW (${norm})`,
      details: 'Confirmed compatibility is only for EV_EPSZFAU49X 0410 / 0411 (H / J).',
    };
  }

  if (/8W0\s*909\s*144\s*G\b/.test(norm)) {
    return {
      status: 'upgrade_required',
      title: 'Update required: 0409 → J/0411',
      details: B9_8W0909144_PROFILE.incompatibleSwWarnings['0409'],
    };
  }
  if (/8W0\s*909\s*144\s*[HJ]\b/.test(norm)) {
    return {
      status: 'compatible',
      title: `Compatible (${norm})`,
      details: '7102 layout (curve14 @ 0x1224, curve10 @ 0x0690) matches H/0410 and J/0411 100%.',
    };
  }
  return {
    status: 'unknown',
    title: `Unverified SW (${norm})`,
    details: 'Confirmed compatibility is only for EV_EPSZFAU49X 0410 / 0411 (H / J).',
  };
}
