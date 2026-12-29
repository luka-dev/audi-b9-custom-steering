import fs from 'node:fs';
import { deflateSync } from 'node:zlib';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

/**
 * Loads raw binary files imported with `?bytes` as synchronous lazy-decoded `Uint8Array` getters.
 * Keeps source assets as real `.bin` / `.zip` / `.odx` files on disk while transparently
 * zlib-compressing compressible files at build time so the browser bundle stays compact.
 */
function binaryAssetsPlugin(): Plugin {
  const SUFFIX = '?bytes';
  const VIRTUAL_PREFIX = '\0bytes:';

  return {
    name: 'binary-assets-bytes',
    enforce: 'pre',
    async resolveId(source, importer, options) {
      if (!source.endsWith(SUFFIX)) return null;
      const cleanSource = source.slice(0, -SUFFIX.length);
      const resolved = await this.resolve(cleanSource, importer, { ...options, skipSelf: true });
      if (!resolved) return null;
      return `${VIRTUAL_PREFIX}${resolved.id}`;
    },
    load(id) {
      if (!id.startsWith(VIRTUAL_PREFIX)) return null;
      const filePath = id.slice(VIRTUAL_PREFIX.length);
      this.addWatchFile(filePath);
      const raw = fs.readFileSync(filePath);
      const deflated = deflateSync(raw, { level: 9 });
      const useZlib = deflated.length + 64 < raw.length;
      const b64 = (useZlib ? deflated : raw).toString('base64');

      const lines = [
        ...(useZlib ? [`import { unzlibSync } from 'fflate';`] : []),
        `const b64 = ${JSON.stringify(b64)};`,
        `let cached = null;`,
        `export default function getBytes() {`,
        `  if (!cached) {`,
        `    const bin = atob(b64);`,
        `    const buf = new Uint8Array(bin.length);`,
        `    for (let i = 0; i < bin.length; i++) buf[i] = bin.charCodeAt(i);`,
        useZlib ? `    cached = unzlibSync(buf);` : `    cached = buf;`,
        `  }`,
        `  return cached;`,
        `}`,
      ];
      return lines.join('\n');
    },
  };
}

export default defineConfig({
  base: './',
  plugins: [binaryAssetsPlugin(), react(), tailwindcss()],
});
