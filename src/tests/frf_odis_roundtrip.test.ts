import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { MASTER_PROFILE } from '../assets/stock/stockPackages';
import { crc32, verifyTrailerCrc32 } from '../core/crc32';
import { packOdxToFrf, unpackFrfToOdx } from '../core/frf';
import { parseOdisPackageZip } from '../core/odisPackage';
import { parseOdx, patchOdxPayload } from '../core/odx';
import {
  exportEditedArtifact,
  importOdisZipProfile,
  importUserFile,
  loadStockWorkspace,
} from '../core/packageService';
import { scaleLayerMode } from '../core/transforms';

const dsRoot = join(process.cwd(), 'datasets');
const a5BinPath = join(dsRoot, 'decoded_bins/X0411/B9_A5_8W2_0853_7102_TOEM.bin');
const s4ZipPath = join(dsRoot, 'odis_packages/B9_S4_8W0_0842_X0411_8W0909852R_8W0909144J.zip');
const s47101BinPath = join(dsRoot, 'decoded_bins/X0411/B9_S4_8W0_0842_7101_SOEM.bin');
const rs57101BinPath = join(dsRoot, 'decoded_bins/X0411/B9_RS5_MY24_8W2_0888_7101_SOEM.bin');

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

    // Patch ODX -> pack FRF -> unpack -> verify ODX CRC + 8KB trailer CRC
    const patchedOdx = patchOdxPayload(ws.odxTemplate, edited);
    const frfBytes = packOdxToFrf(ws.odxFileName, patchedOdx);
    const unpackedFrf = unpackFrfToOdx(frfBytes);
    const parsedFrfOdx = parseOdx(unpackedFrf.odxText);
    expect(parsedFrfOdx.crcValid).toBe(true);
    expect(verifyTrailerCrc32(parsedFrfOdx.payload).valid).toBe(true);
    expect(parsedFrfOdx.payload).toEqual(edited);

    // Reimport ODX -> exact match
    const reimported = importUserFile(ws.odxFileName, Uint8Array.from(patchedOdx, (c) => c.charCodeAt(0) & 0xff));
    expect(reimported.baseBlock7102).toEqual(edited);
  });

  it('exports self-contained 100% ODIS-E .zip for both Non-RS5 (0842) and Real RS5 (0888)', () => {
    const ws = loadStockWorkspace('a5_0853');
    const edited = scaleLayerMode(ws.baseBlock7102, 'curve14', 2, 0.88);

    for (const [target, rev, zdcName] of [
      ['standard', '0842', '8W0909852R'],
      ['rs5', '0888', '8W2909852R'],
    ] as const) {
      const zipOut = exportEditedArtifact(ws, edited, 'odis_zip', 'test_tag', target);
      expect(zipOut.fileName).toContain(rev);
      expect(zipOut.fileName.endsWith('.zip')).toBe(true);

      const reparsed = parseOdisPackageZip(zipOut.bytes);
      expect(reparsed.paramXmlName).toBe('1.xml');
      expect(reparsed.block7102Name).toBe(`DB_044_7102_8W0_${rev}_00_X0411XZFAU49XXTOEM.frf`);
      expect(reparsed.block7102Payload).toEqual(edited);
      expect(verifyTrailerCrc32(reparsed.block7102Payload).valid).toBe(true);

      const name7101 = `DB_044_7101_8W0_${rev}_00_X0411XZFAU49XXSOEM.frf`;
      expect(reparsed.zipEntries[name7101]).toBeDefined();
      const parsed7101 = parseOdx(unpackFrfToOdx(reparsed.zipEntries[name7101]).odxText);
      expect(parsed7101.crcValid).toBe(true);
      expect(parsed7101.payload.length).toBe(65536);

      const xmlText = new TextDecoder('latin1').decode(reparsed.zipEntries['1.xml']);
      expect(xmlText).toContain(`ZDC_NAME="${zdcName}"`);
      expect(xmlText).toContain(`FILENAME="${name7101}"`);
      expect(xmlText).toContain(`FILENAME="${reparsed.block7102Name}"`);

      if (target === 'standard' && existsSync(s47101BinPath)) {
        expect(parsed7101.payload).toEqual(new Uint8Array(readFileSync(s47101BinPath)));
      }
      if (target === 'rs5' && existsSync(rs57101BinPath)) {
        expect(parsed7101.payload).toEqual(new Uint8Array(readFileSync(rs57101BinPath)));
      }
    }
  });

  it('restores custom 7102 profile and detects chassis target from ODIS .zip only', () => {
    const ws = loadStockWorkspace('a5_0853');
    const edited = scaleLayerMode(ws.baseBlock7102, 'curve14', 2, 0.85);

    const stdZip = exportEditedArtifact(ws, edited, 'odis_zip', 'saved_nonrs5', 'standard');
    const restoredStd = importOdisZipProfile(stdZip.fileName, stdZip.bytes);
    expect(restoredStd.block7102Bytes).toEqual(edited);
    expect(restoredStd.detectedChassisTarget).toBe('standard');

    const rs5Zip = exportEditedArtifact(ws, edited, 'odis_zip', 'saved_rs5', 'rs5');
    const restoredRs5 = importOdisZipProfile(rs5Zip.fileName, rs5Zip.bytes);
    expect(restoredRs5.block7102Bytes).toEqual(edited);
    expect(restoredRs5.detectedChassisTarget).toBe('rs5');

    expect(() => importOdisZipProfile('custom.frf', stdZip.bytes)).toThrow(/\.zip/i);
    expect(() => importOdisZipProfile('custom.odx', stdZip.bytes)).toThrow(/\.zip/i);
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
