import { unzlibSync } from 'fflate';
import {
  MASTER_BASE_7102_ZLIB_B64,
  MASTER_ODX_TEMPLATE_ZLIB_B64,
  MASTER_PROFILE,
} from '../assets/stock/stockPackages';
import {
  base64ToBytes,
  withRecalculatedTrailerCrc32,
} from './crc32';
import { packOdxToFrf, unpackFrfToOdx } from './frf';
import { parse7102 } from './mapCodec';
import { buildOdisPackageZip, parseOdisPackageZip, type UnpackedOdisPackage } from './odisPackage';
import { parseOdx, patchOdxPayload } from './odx';
import { hydrateAsStockFromBoilerplate } from './presets';
import type { ExportFormat } from './types';

let cachedMasterBlank7102: Uint8Array | null = null;
let cachedMasterOdxTemplate: string | null = null;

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

export function exportEditedArtifact(
  workspace: LoadedWorkspace,
  editedBytes: Uint8Array,
  format: ExportFormat,
  customTag = 'custom',
): { fileName: string; bytes: Uint8Array; mimeType: string } {
  const safeBytes = withRecalculatedTrailerCrc32(editedBytes);
  const tag = customTag.replace(/[^a-zA-Z0-9_-]/g, '_') || 'custom';

  if (format === 'bin') {
    return {
      fileName: `B9_EPS_7102_${workspace.variantId}_${tag}.bin`,
      bytes: safeBytes,
      mimeType: 'application/octet-stream',
    };
  }

  const patchedOdx = patchOdxPayload(workspace.odxTemplate, safeBytes);
  if (format === 'odx') {
    return {
      fileName: `B9_EPS_7102_${workspace.variantId}_${tag}.odx`,
      bytes: Uint8Array.from(patchedOdx, (c) => c.charCodeAt(0) & 0xff),
      mimeType: 'application/xml',
    };
  }

  if (format === 'frf') {
    const frfBytes = packOdxToFrf(workspace.odxFileName, patchedOdx);
    const prefix = workspace.variantId === 'custom_import' ? 'B9_CUSTOM_7102' : 'B9_MASTER_ZDC_7102';
    return {
      fileName: `${prefix}_${tag}.frf`,
      bytes: frfBytes,
      mimeType: 'application/octet-stream',
    };
  }

  if (!workspace.odisPackage) {
    throw new Error('ODIS ZIP template missing for this workspace');
  }
  const zipBytes = buildOdisPackageZip(workspace.odisPackage, safeBytes);
  return {
    fileName: `ODIS_44_B9_EPS_${workspace.variantId}_${tag}.zip`,
    bytes: zipBytes,
    mimeType: 'application/zip',
  };
}
