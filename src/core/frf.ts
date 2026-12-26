import { unzipSync, zipSync } from 'fflate';
import { FRF_KEY_BASE64 } from '../assets/stock/stockPackages';
import { base64ToBytes } from './crc32';

let cachedDefaultKey: Uint8Array | null = null;

export function getDefaultFrfKey(): Uint8Array {
  if (!cachedDefaultKey) {
    cachedDefaultKey = base64ToBytes(FRF_KEY_BASE64);
  }
  return cachedDefaultKey;
}

/** Symmetric VAG FRF stream cipher (decrypt === encrypt). */
export function xorFrfCipher(data: Uint8Array, key: Uint8Array = getDefaultFrfKey()): Uint8Array {
  const out = new Uint8Array(data.length);
  const kl = key.length;
  let fs = 0;
  let ss = 1;
  for (let i = 0; i < data.length; i++) {
    const kb = key[i % kl];
    fs = ((fs + kb) * 3) & 0xff;
    out[i] = data[i] ^ (fs ^ 0xff ^ ss ^ kb);
    ss = ((ss + 1) * fs) & 0xff;
  }
  return out;
}

export function unpackFrfToOdx(
  frfBytes: Uint8Array,
  key: Uint8Array = getDefaultFrfKey(),
): { odxName: string; odxText: string; odxBytes: Uint8Array } {
  const zipBytes = xorFrfCipher(frfBytes, key);
  if (zipBytes.length < 4 || zipBytes[0] !== 0x50 || zipBytes[1] !== 0x4b) {
    throw new Error('FRF decryption failed (missing PK ZIP header — wrong key or corrupt FRF)');
  }
  const entries = unzipSync(zipBytes);
  const names = Object.keys(entries);
  if (names.length === 0) {
    throw new Error('Decrypted FRF ZIP archive is empty');
  }
  const odxName = names.find((n) => n.toLowerCase().endsWith('.odx')) ?? names[0];
  const odxBytes = entries[odxName];
  const odxText = new TextDecoder('latin1').decode(odxBytes);
  return { odxName, odxText, odxBytes };
}

export function packOdxToFrf(
  odxName: string,
  odxTextOrBytes: string | Uint8Array,
  key: Uint8Array = getDefaultFrfKey(),
): Uint8Array {
  const odxBytes =
    typeof odxTextOrBytes === 'string'
      ? Uint8Array.from(odxTextOrBytes, (ch) => ch.charCodeAt(0) & 0xff)
      : odxTextOrBytes;

  const zipBytes = zipSync({ [odxName]: [odxBytes, { level: 6 }] });
  return xorFrfCipher(zipBytes, key);
}
