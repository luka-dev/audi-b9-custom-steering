import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { zipSync } from 'fflate';
import { MASTER_PROFILE } from '../assets/stock/stockPackages';
import { crc32, verifyTrailerCrc32 } from '../core/crc32';
import { packOdxToFrf, unpackFrfToOdx } from '../core/frf';
import { buildOdisPackageZip, parseOdisPackageZip } from '../core/odisPackage';
import { parseOdx, patchOdxPayload } from '../core/odx';
import {
  detectChassisTargetFromEntries,
  exportEditedArtifact,
  importOdisZipProfile,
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

    // Direct ODX re-parse -> exact match
    const reparsedOdx = parseOdx(patchedOdx);
    expect(reparsedOdx.crcValid).toBe(true);
    expect(reparsedOdx.payload).toEqual(edited);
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

    // P1-1: Outer filename must NEVER override internal ZIP entry chassis markers
    expect(importOdisZipProfile('my-rs5-tune_0888.zip', stdZip.bytes).detectedChassisTarget).toBe('standard');
    expect(importOdisZipProfile('non-rs5-backup_0842.zip', rs5Zip.bytes).detectedChassisTarget).toBe('rs5');
    expect(detectChassisTargetFromEntries(['DB_044_7101_0842.frf', 'DB_044_7102_0888.frf'])).toBeNull();
    expect(detectChassisTargetFromEntries(['1.xml', 'custom_7102.frf'])).toBeNull();
  });

  it('rejects corrupt 7102 trailer CRC32, wrong SOURCE-START-ADDRESS, and missing COMPRESSED_DATA', () => {
    const ws = loadStockWorkspace('a5_0853');
    const stdZip = exportEditedArtifact(ws, ws.baseBlock7102, 'odis_zip', 'crc_check', 'standard');
    const unpacked = parseOdisPackageZip(stdZip.bytes);

    // Corrupt trailer CRC32 inside valid ODX container -> importOdisZipProfile must reject
    const badTrailer = new Uint8Array(ws.baseBlock7102);
    badTrailer[badTrailer.length - 1] ^= 0xff;
    const corruptZip = buildOdisPackageZip(unpacked, badTrailer);
    expect(() => importOdisZipProfile('corrupt_trailer.zip', corruptZip)).toThrow(/trailer CRC32/i);

    // Wrong SOURCE-START-ADDRESS (e.g. 7101 masquerading under a 7102 filename) -> reject
    const wrongAddrOdx = unpacked.odx7102Template.replace(
      /<SOURCE-START-ADDRESS>[^<]+<\/SOURCE-START-ADDRESS>/,
      '<SOURCE-START-ADDRESS>00007101</SOURCE-START-ADDRESS>',
    );
    const wrongAddrFrf = packOdxToFrf('DB_044_7102_8W0_0842_00_X0411XZFAU49XXTOEM.odx', wrongAddrOdx);
    const wrongAddrZip = zipSync({
      'DB_044_7102_8W0_0842_00_X0411XZFAU49XXTOEM.frf': [wrongAddrFrf, { level: 6 }],
    });
    expect(() => parseOdisPackageZip(wrongAddrZip)).toThrow(/7101|expected 7102/i);

    // Missing <COMPRESSED_DATA> in ParametrizeData XML -> buildOdisPackageZip must throw (not silently skip)
    const brokenXmlPkg = {
      ...unpacked,
      zipEntries: {
        ...unpacked.zipEntries,
        '1.xml': new TextEncoder().encode('<PARAMETRIZE_DATA></PARAMETRIZE_DATA>'),
      },
    };
    expect(() => buildOdisPackageZip(brokenXmlPkg, ws.baseBlock7102)).toThrow(/COMPRESSED_DATA/i);
  });

  it.skipIf(!existsSync(s4ZipPath))(
    'round-trips user-imported ODIS ZIP with synchronized outer & inner TAR payloads',
    () => {
      const basePkg = parseOdisPackageZip(new Uint8Array(readFileSync(s4ZipPath)));
      const edited = scaleLayerMode(basePkg.block7102Payload, 'curve14', 2, 0.9);
      const rebuiltZip = buildOdisPackageZip(basePkg, edited);
      const reparsedZip = parseOdisPackageZip(rebuiltZip);
      expect(reparsedZip.block7102Payload).toEqual(edited);
      expect(crc32(reparsedZip.block7102Payload)).toBe(crc32(edited));
    },
  );
});
