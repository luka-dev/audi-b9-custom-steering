import { unzipSync, zipSync } from 'fflate';
import { base64ToBytes, bytesToBase64 } from './crc32';
import { packOdxToFrf, unpackFrfToOdx } from './frf';
import { parseOdx, patchOdxPayload } from './odx';

export interface TarEntry {
  name: string;
  data: Uint8Array;
  mode: number;
  mtime: number;
}

export function parseTar(tarBytes: Uint8Array): TarEntry[] {
  const entries: TarEntry[] = [];
  let offset = 0;

  while (offset + 512 <= tarBytes.length) {
    const header = tarBytes.subarray(offset, offset + 512);
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (header[i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const nameEnd = header.indexOf(0);
    const name = new TextDecoder('latin1').decode(
      header.subarray(0, nameEnd >= 0 && nameEnd < 100 ? nameEnd : 100),
    );
    const sizeStr = new TextDecoder('latin1')
      .decode(header.subarray(124, 136))
      .replace(/\0.*$/, '')
      .trim();
    const modeStr = new TextDecoder('latin1')
      .decode(header.subarray(100, 108))
      .replace(/\0.*$/, '')
      .trim();
    const mtimeStr = new TextDecoder('latin1')
      .decode(header.subarray(136, 148))
      .replace(/\0.*$/, '')
      .trim();

    const size = sizeStr ? parseInt(sizeStr, 8) : 0;
    const mode = modeStr ? parseInt(modeStr, 8) : 0o644;
    const mtime = mtimeStr ? parseInt(mtimeStr, 8) : 0;

    offset += 512;
    const data = tarBytes.slice(offset, offset + size);
    entries.push({ name, data, mode, mtime });

    const padded = Math.ceil(size / 512) * 512;
    offset += padded;
  }

  return entries;
}

function writeAsciiField(buf: Uint8Array, offset: number, len: number, str: string): void {
  for (let i = 0; i < len && i < str.length; i++) {
    buf[offset + i] = str.charCodeAt(i) & 0xff;
  }
}

export function buildTar(entries: TarEntry[]): Uint8Array {
  const chunks: Uint8Array[] = [];
  let totalSize = 0;

  for (const entry of entries) {
    const header = new Uint8Array(512);
    writeAsciiField(header, 0, 100, entry.name);
    writeAsciiField(header, 100, 8, entry.mode.toString(8).padStart(7, '0') + '\0');
    writeAsciiField(header, 108, 8, '0000000\0');
    writeAsciiField(header, 116, 8, '0000000\0');
    writeAsciiField(header, 124, 12, entry.data.length.toString(8).padStart(11, '0') + '\0');
    writeAsciiField(header, 136, 12, entry.mtime.toString(8).padStart(11, '0') + '\0');
    for (let i = 148; i < 156; i++) header[i] = 0x20; // checksum placeholder spaces
    header[156] = 0x30; // '0' regular file
    writeAsciiField(header, 257, 6, 'ustar\0');
    writeAsciiField(header, 263, 2, '00');

    let sum = 0;
    for (let i = 0; i < 512; i++) sum += header[i];
    writeAsciiField(header, 148, 8, sum.toString(8).padStart(6, '0') + '\0 ');

    chunks.push(header);
    totalSize += 512;

    const paddedLen = Math.ceil(entry.data.length / 512) * 512;
    const body = new Uint8Array(paddedLen);
    body.set(entry.data);
    chunks.push(body);
    totalSize += paddedLen;
  }

  // Two 512-byte zero trailer blocks
  chunks.push(new Uint8Array(1024));
  totalSize += 1024;

  const out = new Uint8Array(totalSize);
  let pos = 0;
  for (const c of chunks) {
    out.set(c, pos);
    pos += c.length;
  }
  return out;
}

export interface UnpackedOdisPackage {
  zipEntries: Record<string, Uint8Array>;
  paramXmlName: string;
  block7102Name: string;
  odx7102Template: string;
  block7102Payload: Uint8Array;
  is7102Frf: boolean;
}

export function parseOdisPackageZip(zipBytes: Uint8Array): UnpackedOdisPackage {
  const zipEntries = unzipSync(zipBytes);
  const names = Object.keys(zipEntries);

  const block7102Matches = names.filter((n) => /7102.*\.(frf|odx)$/i.test(n));
  if (block7102Matches.length !== 1) {
    throw new Error(
      block7102Matches.length === 0
        ? 'ODIS ZIP does not contain a 7102 .frf or .odx datablock'
        : `ODIS ZIP has ambiguous 7102 entries: ${block7102Matches.join(', ')}`,
    );
  }
  const block7102Name = block7102Matches[0];

  const is7102Frf = block7102Name.toLowerCase().endsWith('.frf');
  const raw7102 = zipEntries[block7102Name];
  const odx7102Template = is7102Frf ? unpackFrfToOdx(raw7102).odxText : new TextDecoder('latin1').decode(raw7102);
  const parsed7102 = parseOdx(odx7102Template);
  if (!parsed7102.crcValid) {
    throw new Error(`Invalid ODX CRC32 in ${block7102Name}`);
  }
  if (parsed7102.sourceStartAddress && !/7102$/i.test(parsed7102.sourceStartAddress)) {
    throw new Error(
      `Unsupported target block ${parsed7102.sourceStartAddress} in ${block7102Name} (expected 7102)`,
    );
  }

  const paramXmlName =
    names.find((n) => /parametrizedata.*\.xml$/i.test(n)) ??
    names.find((n) => n.toLowerCase().endsWith('.xml') && !/repairadvice/i.test(n)) ??
    '';

  return {
    zipEntries,
    paramXmlName,
    block7102Name,
    odx7102Template,
    block7102Payload: parsed7102.payload,
    is7102Frf,
  };
}

/**
 * Rebuilds a full ODIS-E ParametrizeData ZIP with updated 7102 block both in the
 * outer ZIP entry and inside the ParametrizeData XML's <COMPRESSED_DATA> base64 tar.
 */
export function buildOdisPackageZip(
  basePkg: UnpackedOdisPackage,
  updated7102Payload: Uint8Array,
): Uint8Array {
  const patchedOdx = patchOdxPayload(basePkg.odx7102Template, updated7102Payload);
  const innerOdxName = basePkg.is7102Frf
    ? unpackFrfToOdx(basePkg.zipEntries[basePkg.block7102Name]).odxName
    : basePkg.block7102Name;

  const updatedBlockBytes = basePkg.is7102Frf
    ? packOdxToFrf(innerOdxName, patchedOdx)
    : Uint8Array.from(patchedOdx, (c) => c.charCodeAt(0) & 0xff);

  const newZipEntries: Record<string, [Uint8Array, { level: 6 }]> = {};
  for (const [k, v] of Object.entries(basePkg.zipEntries)) {
    if (k === basePkg.block7102Name) {
      newZipEntries[k] = [updatedBlockBytes, { level: 6 }];
    } else if (basePkg.paramXmlName && k === basePkg.paramXmlName) {
      const xmlStr = new TextDecoder('latin1').decode(v);
      const patchedXml = patchParamXmlTar(xmlStr, basePkg.block7102Name, updatedBlockBytes);
      newZipEntries[k] = [
        Uint8Array.from(patchedXml, (c) => c.charCodeAt(0) & 0xff),
        { level: 6 },
      ];
    } else {
      newZipEntries[k] = [v, { level: 6 }];
    }
  }

  return zipSync(newZipEntries);
}

function patchParamXmlTar(
  xmlStr: string,
  targetEntryName: string,
  updatedBlockBytes: Uint8Array,
): string {
  const m = xmlStr.match(/(<COMPRESSED_DATA[^>]*>)([\s\S]*?)(<\/COMPRESSED_DATA>)/);
  if (!m) {
    throw new Error('ODIS ParametrizeData XML is missing <COMPRESSED_DATA> inner TAR block');
  }

  const tarRaw = base64ToBytes(m[2]);
  const tarEntries = parseTar(tarRaw);
  const baseTarget = targetEntryName.split('/').pop() ?? targetEntryName;
  let matchCount = 0;
  const replaced = tarEntries.map((entry) => {
    const baseEntry = entry.name.split('/').pop() ?? entry.name;
    if (entry.name === targetEntryName || baseEntry === baseTarget) {
      matchCount++;
      return { ...entry, data: updatedBlockBytes };
    }
    return entry;
  });
  if (matchCount !== 1) {
    throw new Error(
      matchCount === 0
        ? `ODIS inner TAR missing 7102 entry "${targetEntryName}"`
        : `ODIS inner TAR has ambiguous 7102 entries (${matchCount}) matching "${targetEntryName}"`,
    );
  }
  const newTar = buildTar(replaced);
  const newB64 = bytesToBase64(newTar);

  const newTag = m[1]
    .replace(/BYTES_UNCOMPRESSED="\d+"/, `BYTES_UNCOMPRESSED="${newB64.length}"`)
    .replace(/BYTES_COMPRESSED="\d+"/, `BYTES_COMPRESSED="${newB64.length}"`);

  return xmlStr.replace(
    /<COMPRESSED_DATA[^>]*>[\s\S]*?<\/COMPRESSED_DATA>/,
    () => `${newTag}\n${newB64}\n</COMPRESSED_DATA>`,
  );
}
