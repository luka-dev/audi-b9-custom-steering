/// <reference types="vite/client" />

declare module '*?bytes' {
  const getBytes: () => Uint8Array;
  export default getBytes;
}
