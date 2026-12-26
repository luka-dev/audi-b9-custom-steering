import { bytesToHex, crc32, formatHex32, hexToBytes } from './crc32';
import { compressLzss10, decompressLzss10 } from './lzss10';

export interface ParsedOdxContainer {
  blockName: string;
  sourceStartAddress: string;
  method: string;
  uncompressedSize: number;
  compressedSize: number;
  storedCrc32: number | null;
  computedCrc32: number;
  crcValid: boolean;
  payload: Uint8Array;
  rawText: string;
}

export function parseOdx(odxText: string): ParsedOdxContainer {
  const flashId = odxText.match(/<FLASH\s+ID="([^"]+)"/)?.[1] ?? 'unknown';
  const sourceStartAddress =
    odxText.match(/<SOURCE-START-ADDRESS>([^<]+)<\/SOURCE-START-ADDRESS>/)?.[1]?.trim() ?? '';
  const method =
    odxText.match(/<ENCRYPT-COMPRESS-METHOD[^>]*>([0-9A-Fa-f]+)<\/ENCRYPT-COMPRESS-METHOD>/)?.[1] ??
    'A0';
  const usizeStr = odxText.match(/<UNCOMPRESSED-SIZE>(\d+)<\/UNCOMPRESSED-SIZE>/)?.[1];
  const csizeStr = odxText.match(/<COMPRESSED-SIZE>(\d+)<\/COMPRESSED-SIZE>/)?.[1];
  const dataMatch = odxText.match(/<DATA>([\s\S]*?)<\/DATA>/);

  if (!usizeStr || !dataMatch) {
    throw new Error(`Invalid ODX XML (${flashId}): missing UNCOMPRESSED-SIZE or DATA`);
  }

  const uncompressedSize = parseInt(usizeStr, 10);
  const compressed = hexToBytes(dataMatch[1]);
  const compressedSize = csizeStr ? parseInt(csizeStr, 10) : compressed.length;
  if (csizeStr && compressed.length !== compressedSize) {
    throw new Error(
      `ODX compressed size mismatch: header=${compressedSize}, actual=${compressed.length}`,
    );
  }

  const normMethod = method.trim().toUpperCase();
  let payload: Uint8Array;
  if (normMethod === 'A0') {
    payload = decompressLzss10(compressed, uncompressedSize);
  } else if (normMethod === '00' || normMethod === '0') {
    if (compressed.length !== uncompressedSize) {
      throw new Error(
        `ODX raw payload size mismatch: expected ${uncompressedSize}, got ${compressed.length}`,
      );
    }
    payload = compressed;
  } else {
    throw new Error(`Unsupported ODX ENCRYPT-COMPRESS-METHOD "${method}" (expected A0 or 00)`);
  }

  const crcHex = odxText.match(
    /CRC32<\/SECURITY-METHOD>\s*<FW-CHECKSUM[^>]*>([0-9A-Fa-f]+)<\/FW-CHECKSUM>/,
  )?.[1];
  const storedCrc32 = crcHex ? parseInt(crcHex, 16) >>> 0 : null;
  const computedCrc32 = crc32(payload);

  return {
    blockName: flashId,
    sourceStartAddress,
    method: normMethod,
    uncompressedSize,
    compressedSize,
    storedCrc32,
    computedCrc32,
    crcValid: storedCrc32 !== null && storedCrc32 === computedCrc32,
    payload,
    rawText: odxText,
  };
}

export function patchOdxPayload(templateOdxText: string, payload: Uint8Array): string {
  const method =
    templateOdxText.match(
      /<ENCRYPT-COMPRESS-METHOD[^>]*>([0-9A-Fa-f]+)<\/ENCRYPT-COMPRESS-METHOD>/,
    )?.[1] ?? 'A0';

  const compressed = method[0].toUpperCase() === 'A' ? compressLzss10(payload) : payload;
  const bareHex = bytesToHex(compressed, true);
  const fullCrcHex = formatHex32(crc32(payload));

  let patched = templateOdxText;
  if (!/<DATA>[\s\S]*?<\/DATA>/.test(patched)) {
    throw new Error('Cannot patch ODX: missing <DATA> element');
  }
  patched = patched.replace(/<DATA>[\s\S]*?<\/DATA>/, () => `<DATA>${bareHex}</DATA>`);
  patched = patched.replace(
    /<COMPRESSED-SIZE>\d+<\/COMPRESSED-SIZE>/,
    `<COMPRESSED-SIZE>${compressed.length}</COMPRESSED-SIZE>`,
  );
  patched = patched.replace(
    /<UNCOMPRESSED-SIZE>\d+<\/UNCOMPRESSED-SIZE>/,
    `<UNCOMPRESSED-SIZE>${payload.length}</UNCOMPRESSED-SIZE>`,
  );
  patched = patched.replace(
    /(CRC32<\/SECURITY-METHOD>\s*<FW-CHECKSUM[^>]*>)[0-9A-Fa-f]+(<\/FW-CHECKSUM>)/,
    `$1${fullCrcHex}$2`,
  );

  return patched;
}
