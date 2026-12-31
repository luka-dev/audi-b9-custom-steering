import {
  getMasterBase7102Bytes,
  getMasterOdxTemplateBytes,
  getOdisPkgRs50888Bytes,
  getOdisPkgStandard0842Bytes,
  MASTER_PROFILE,
} from '../assets/stock/stockPackages';
import { withRecalculatedTrailerCrc32 } from './crc32';
import { parse7102 } from './mapCodec';
import { buildOdisPackageZip, parseOdisPackageZip, type UnpackedOdisPackage } from './odisPackage';
import { patchOdxPayload } from './odx';
import { hydrateAsStockFromBoilerplate } from './presets';
import type { ExportFormat, OdisChassisTarget } from './types';

let cachedMasterOdxTemplate: string | null = null;
const cachedOdisTemplates: Partial<Record<OdisChassisTarget, UnpackedOdisPackage>> = {};

/** Returns a built-in 100%-ODIS-compatible ZIP template (7101 + XML + 7102 shell) per hardware target. */
export function getMasterOdisPackage(chassis: OdisChassisTarget): UnpackedOdisPackage {
  const existing = cachedOdisTemplates[chassis];
  if (existing) return existing;
  const zipBytes = chassis === 'rs5' ? getOdisPkgRs50888Bytes() : getOdisPkgStandard0842Bytes();
  const parsed = parseOdisPackageZip(zipBytes);
  cachedOdisTemplates[chassis] = parsed;
  return parsed;
}

/** Returns a fresh copy of the raw blank 7102 ZDC boilerplate (curve14 and curve10 Y cells zeroed). */
export function getBlankMasterBase7102(): Uint8Array {
  return new Uint8Array(getMasterBase7102Bytes());
}

function getMasterOdxTemplate(): string {
  if (!cachedMasterOdxTemplate) {
    cachedMasterOdxTemplate = new TextDecoder('latin1').decode(getMasterOdxTemplateBytes());
  }
  return cachedMasterOdxTemplate;
}

export interface LoadedWorkspace {
  sourceLabel: string;
  variantId: string;
  baseBlock7102: Uint8Array;
  odxTemplate: string;
  odxFileName: string;
  frfFileName: string;
  odisPackage: UnpackedOdisPackage | null;
}

export function loadStockWorkspace(assetId = MASTER_PROFILE.id): LoadedWorkspace {
  if (assetId !== MASTER_PROFILE.id) {
    throw new Error(
      `Unknown stock asset id: ${assetId} (only ${MASTER_PROFILE.id} boilerplate is bundled)`,
    );
  }

  const hydrated = hydrateAsStockFromBoilerplate(getBlankMasterBase7102());
  const parsed = parse7102(hydrated);
  const odxTemplate = patchOdxPayload(getMasterOdxTemplate(), parsed.bytes);
  const baseName = 'DB_044_7102_8W0_0853_00_X0411XZFAU49XXTOEM';

  return {
    sourceLabel: MASTER_PROFILE.label,
    variantId: MASTER_PROFILE.id,
    baseBlock7102: parsed.bytes,
    odxTemplate,
    odxFileName: `${baseName}.odx`,
    frfFileName: `${baseName}.frf`,
    odisPackage: null,
  };
}

export interface ImportedZipProfile {
  sourceLabel: string;
  block7102Bytes: Uint8Array;
  detectedChassisTarget: OdisChassisTarget | null;
}

/**
 * Infers hardware chassis target strictly from internal ZIP entry names (never the outer
 * user-renamed file name). Returns `null` if markers are absent or conflicting.
 */
export function detectChassisTargetFromEntries(entryNames: string[]): OdisChassisTarget | null {
  const joined = entryNames.join(' ');
  const hasRs5 = /(?:^|[^a-z0-9])(0888|0848)(?:$|[^a-z0-9])/i.test(joined);
  const hasStandard = /(?:^|[^a-z0-9])(0842|0853|0851|0781)(?:$|[^a-z0-9])/i.test(joined);
  if (hasRs5 && !hasStandard) return 'rs5';
  if (hasStandard && !hasRs5) return 'standard';
  return null;
}

/**
 * Restores a custom 7102 steering profile from an ODIS-E `.zip` package only.
 * Rejects non-`.zip` files and validates ODX CRC32, SOURCE-START-ADDRESS (7102),
 * 7102 structure, and 7102 trailer CRC32 (`0x1FFC`).
 */
export function importOdisZipProfile(
  fileName: string,
  fileBytes: Uint8Array,
): ImportedZipProfile {
  if (!fileName.toLowerCase().endsWith('.zip')) {
    throw new Error(`Only ODIS .zip packages can be imported (got "${fileName}").`);
  }
  const odisPkg = parseOdisPackageZip(fileBytes);
  const parsed = parse7102(odisPkg.block7102Payload);
  if (!parsed.trailerCrcValid) {
    throw new Error(
      `Invalid 7102 trailer CRC32 in "${fileName}" (stored 0x${parsed.trailerCrcStored.toString(16).padStart(8, '0')}, computed 0x${parsed.trailerCrcComputed.toString(16).padStart(8, '0')}).`,
    );
  }
  return {
    sourceLabel: `Restored from ${fileName}`,
    block7102Bytes: parsed.bytes,
    detectedChassisTarget: detectChassisTargetFromEntries(Object.keys(odisPkg.zipEntries)),
  };
}

export function exportEditedArtifact(
  _workspace: LoadedWorkspace,
  editedBytes: Uint8Array,
  _format: ExportFormat = 'odis_zip',
  customTag = 'custom',
  chassisTarget: OdisChassisTarget = 'standard',
): { fileName: string; bytes: Uint8Array; mimeType: string } {
  const safeBytes = withRecalculatedTrailerCrc32(editedBytes);
  const tag = customTag.replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom';
  const odisPkg = getMasterOdisPackage(chassisTarget);
  const zipBytes = buildOdisPackageZip(odisPkg, safeBytes);
  const chassisSlug = chassisTarget === 'rs5' ? 'RS5_0888' : 'NonRS5_0842';
  return {
    fileName: `ODIS_44_B9_EPS_${chassisSlug}_${tag}.zip`,
    bytes: zipBytes,
    mimeType: 'application/zip',
  };
}
