import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MASTER_PROFILE } from '../assets/stock/stockPackages';
import { crc32, verifyTrailerCrc32 } from '../core/crc32';
import { unpackFrfToOdx } from '../core/frf';
import { parseOdisPackageZip } from '../core/odisPackage';
import { parseOdx } from '../core/odx';
import {
  exportEditedArtifact,
  importUserFile,
  loadStockWorkspace,
} from '../core/packageService';
import { scaleLayerMode } from '../core/transforms';

const dsRoot = join(process.cwd(), 'datasets');
const a5BinPath = join(dsRoot, 'decoded_bins/X0411/B9_A5_8W2_0853_7102_TOEM.bin');
const s4ZipPath = join(dsRoot, 'odis_packages/B9_S4_8W0_0842_X0411_8W0909852R_8W0909144J.zip');

describe('Master ZDC ODX / FRF & ODIS ZIP round-trips', () => {
  it('loads the single Master ZDC boilerplate (0853) and validates trailer + ODX CRC-32', () => {
    const ws = loadStockWorkspace(MASTER_PROFILE.id);
    expect(ws.baseBlock7102.length).toBe(8192);
    expect(verifyTrailerCrc32(ws.baseBlock7102).valid).toBe(true);
    const parsedOdx = parseOdx(ws.odxTemplate);
    expect(parsedOdx.crcValid).toBe(true);
    expect(parsedOdx.payload).toEqual(ws.baseBlock7102);
  });

  it.skipIf(!existsSync(a5BinPath))(
    'matches 0853 OEM decoded_bin byte-for-byte from datasets/',
    () => {
      const diskBytes = new Uint8Array(readFileSync(a5BinPath));
      const ws = loadStockWorkspace('a5_0853');
      expect(ws.baseBlock7102).toEqual(diskBytes);
    },
  );

  it('round-trips edited Master ZDC curves through ODX and FRF with both CRCs valid', () => {
    const ws = loadStockWorkspace('a5_0853');
    const edited = scaleLayerMode(ws.baseBlock7102, 'curve14', 2, 0.9); // -10% Dynamic curve14

    // Export FRF -> unpack -> verify ODX CRC + 8KB trailer CRC
    const frfOut = exportEditedArtifact(ws, edited, 'frf', 'dyn90');
    const unpackedFrf = unpackFrfToOdx(frfOut.bytes);
    const parsedFrfOdx = parseOdx(unpackedFrf.odxText);
    expect(parsedFrfOdx.crcValid).toBe(true);
    expect(verifyTrailerCrc32(parsedFrfOdx.payload).valid).toBe(true);
    expect(parsedFrfOdx.payload).toEqual(edited);

    // Export ODX -> importUserFile -> exact match
    const odxOut = exportEditedArtifact(ws, edited, 'odx', 'dyn90');
    const reimported = importUserFile(odxOut.fileName, odxOut.bytes);
    expect(reimported.baseBlock7102).toEqual(edited);
  });

  it.skipIf(!existsSync(s4ZipPath))(
    'round-trips user-imported ODIS ZIP with synchronized outer & inner TAR payloads',
    () => {
      const ws = importUserFile('B9_S4.zip', new Uint8Array(readFileSync(s4ZipPath)));
      const edited = scaleLayerMode(ws.baseBlock7102, 'curve14', 2, 0.9);
      const zipOut = exportEditedArtifact(ws, edited, 'odis_zip', 'dyn90');
      const reparsedZip = parseOdisPackageZip(zipOut.bytes);
      expect(reparsedZip.block7102Payload).toEqual(edited);
      expect(crc32(reparsedZip.block7102Payload)).toBe(crc32(edited));
    },
  );
});
