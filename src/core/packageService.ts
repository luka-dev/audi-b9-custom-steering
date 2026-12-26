import { unzlibSync } from 'fflate';
import {
  MASTER_BASE_7102_ZLIB_B64,
  MASTER_ODX_TEMPLATE_ZLIB_B64,
  MASTER_PROFILE,
  ODIS_PKG_RS5_0888_ZLIB_B64,
  ODIS_PKG_STANDARD_0842_ZLIB_B64,
} from '../assets/stock/stockPackages';
import {
  base64ToBytes,
  withRecalculatedTrailerCrc32,
} from './crc32';
import { unpackFrfToOdx } from './frf';
import { parse7102 } from './mapCodec';
import { buildOdisPackageZip, parseOdisPackageZip, type UnpackedOdisPackage } from './odisPackage';
import { parseOdx, patchOdxPayload } from './odx';
import { hydrateAsStockFromBoilerplate } from './presets';
import type { ExportFormat, OdisChassisTarget } from './types';

let cachedMasterBlank7102: Uint8Array | null = null;
let cachedMasterOdxTemplate: string | null = null;
const cachedOdisTemplates: Partial<Record<OdisChassisTarget, UnpackedOdisPackage>> = {};

/** Returns a built-in 100%-ODIS-compatible ZIP template (7101 + XML + 7102 shell) per hardware target. */
export function getMasterOdisPackage(chassis: OdisChassisTarget): UnpackedOdisPackage {
  const existing = cachedOdisTemplates[chassis];
  if (existing) return existing;
  const b64 = chassis === 'rs5' ? ODIS_PKG_RS5_0888_ZLIB_B64 : ODIS_PKG_STANDARD_0842_ZLIB_B64;
  const zipBytes = unzlibSync(base64ToBytes(b64));
  const parsed = parseOdisPackageZip(zipBytes);
  cachedOdisTemplates[chassis] = parsed;
  return parsed;
}

/** Returns the raw blank 7102 ZDC boilerplate (curve14 and curve10 Y cells zeroed). */
export function getBlankMasterBase7102(): Uint8Array {
  if (!cachedMasterBlank7102) {
    cachedMasterBlank7102 = unzlibSync(base64ToBytes(MASTER_BASE_7102_ZLIB_B64));
  }
  return new Uint8Array(cachedMasterBlank7102);
}

function getMasterOdxTemplate(): string {
  if (!cachedMasterOdxTemplate) {
    const raw = unzlibSync(base64ToBytes(MASTER_ODX_TEMPLATE_ZLIB_B64));
    cachedMasterOdxTemplate = new TextDecoder('latin1').decode(raw);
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
    throw new Error(`Unknown stock asset id: ${assetId} (only ${MASTER_PROFILE.id} boilerplate is bundled)`);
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

export function importUserFile(
  fileName: string,
  fileBytes: Uint8Array,
  fallbackAssetId = 'a5_0853',
): LoadedWorkspace {
  const lower = fileName.toLowerCase();
  const fallback = loadStockWorkspace(fallbackAssetId);

  if (lower.endsWith('.zip')) {
    const odisPkg = parseOdisPackageZip(fileBytes);
    const baseName = odisPkg.block7102Name.replace(/\.(frf|odx)$/i, '');
    const parsed = parse7102(odisPkg.block7102Payload);
    return {
      sourceLabel: `Imported ODIS ZIP: ${fileName}`,
      variantId: 'custom_import',
      baseBlock7102: parsed.bytes,
      odxTemplate: odisPkg.odx7102Template,
      odxFileName: `${baseName}.odx`,
      frfFileName: `${baseName}.frf`,
      odisPackage: odisPkg,
    };
  }

  if (lower.endsWith('.frf')) {
    const { odxName, odxText } = unpackFrfToOdx(fileBytes);
    const parsedOdx = parseOdx(odxText);
    if (!parsedOdx.crcValid) {
      throw new Error(`ODX CRC32 mismatch in ${fileName}`);
    }
    if (parsedOdx.sourceStartAddress && !/7102$/i.test(parsedOdx.sourceStartAddress)) {
      throw new Error(`Unsupported target block ${parsedOdx.sourceStartAddress} (expected 7102)`);
    }
    const parsed = parse7102(parsedOdx.payload);
    const baseName = odxName.replace(/\.odx$/i, '');
    return {
      sourceLabel: `Imported FRF: ${fileName}`,
      variantId: 'custom_import',
      baseBlock7102: parsed.bytes,
      odxTemplate: odxText,
      odxFileName: odxName,
      frfFileName: `${baseName}.frf`,
      odisPackage: fallback.odisPackage,
    };
  }

  if (lower.endsWith('.odx')) {
    const odxText = new TextDecoder('latin1').decode(fileBytes);
    const parsedOdx = parseOdx(odxText);
    if (!parsedOdx.crcValid) {
      throw new Error(`ODX CRC32 mismatch in ${fileName}`);
    }
    if (parsedOdx.sourceStartAddress && !/7102$/i.test(parsedOdx.sourceStartAddress)) {
      throw new Error(`Unsupported target block ${parsedOdx.sourceStartAddress} (expected 7102)`);
    }
    const parsed = parse7102(parsedOdx.payload);
    const baseName = fileName.replace(/\.odx$/i, '');
    return {
      sourceLabel: `Imported ODX: ${fileName}`,
      variantId: 'custom_import',
      baseBlock7102: parsed.bytes,
      odxTemplate: odxText,
      odxFileName: fileName,
      frfFileName: `${baseName}.frf`,
      odisPackage: fallback.odisPackage,
    };
  }

  if (lower.endsWith('.bin')) {
    const parsed = parse7102(fileBytes);
    return {
      sourceLabel: `Imported BIN: ${fileName}`,
      variantId: 'custom_import',
      baseBlock7102: parsed.bytes,
      odxTemplate: fallback.odxTemplate,
      odxFileName: fallback.odxFileName,
      frfFileName: fallback.frfFileName,
      odisPackage: fallback.odisPackage,
    };
  }

  throw new Error(`Unsupported file format "${fileName}". Expected .bin, .odx, .frf or .zip.`);
}

export interface ImportedZipProfile {
  sourceLabel: string;
  block7102Bytes: Uint8Array;
  detectedChassisTarget: OdisChassisTarget | null;
}

function detectChassisTargetFromZip(
  fileName: string,
  entryNames: string[],
): OdisChassisTarget | null {
  const candidates = [...entryNames, fileName].join(' ');
  if (/(?:^|[^a-z0-9])(0888|0848)(?:$|[^a-z0-9])|\brs5\b/i.test(candidates) && !/non[-_ ]?rs5/i.test(candidates)) {
    return 'rs5';
  }
  if (/(?:^|[^a-z0-9])(0842|0853|0851|0781)(?:$|[^a-z0-9])|non[-_ ]?rs5/i.test(candidates)) {
    return 'standard';
  }
  return null;
}

/**
 * Restores a custom 7102 steering profile from an ODIS-E `.zip` package only.
 * Rejects non-`.zip` files and validates embedded ODX CRC32 and 7102 structure.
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
  return {
    sourceLabel: `Restored from ${fileName}`,
    block7102Bytes: parsed.bytes,
    detectedChassisTarget: detectChassisTargetFromZip(fileName, Object.keys(odisPkg.zipEntries)),
  };
}

export function exportEditedArtifact(
  workspace: LoadedWorkspace,
  editedBytes: Uint8Array,
  _format: ExportFormat = 'odis_zip',
  customTag = 'custom',
  chassisTarget: OdisChassisTarget = 'standard',
): { fileName: string; bytes: Uint8Array; mimeType: string } {
  const safeBytes = withRecalculatedTrailerCrc32(editedBytes);
  const tag = customTag.replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom';

  const odisPkg =
    workspace.variantId === 'custom_import' && workspace.odisPackage
      ? workspace.odisPackage
      : getMasterOdisPackage(chassisTarget);
  const zipBytes = buildOdisPackageZip(odisPkg, safeBytes);
  const chassisSlug =
    workspace.variantId === 'custom_import' && workspace.odisPackage
      ? workspace.variantId
      : chassisTarget === 'rs5'
        ? 'RS5_0888'
        : 'NonRS5_0842';
  return {
    fileName: `ODIS_44_B9_EPS_${chassisSlug}_${tag}.zip`,
    bytes: zipBytes,
    mimeType: 'application/zip',
  };
}
