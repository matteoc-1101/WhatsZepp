export const PROBE = 'runtime-v1'

export function runtimeCapabilities() {
  return {
    fetch: typeof fetch === 'function',
    webSocket: typeof WebSocket === 'function',
    subtleCrypto: typeof crypto !== 'undefined' && Boolean(crypto.subtle),
    secureRandom: typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function',
    wasm: checkWasm(typeof WebAssembly === 'undefined' ? undefined : WebAssembly),
    bigint: typeof BigInt === 'function',
    utf8: typeof TextEncoder === 'function' && typeof TextDecoder === 'function',
    node: typeof process !== 'undefined' && Boolean(process.versions && process.versions.node),
  }
}

export const TRANSPORT = 'transport-v1'
export const TRANSPORT_STATUS = 'transport-status-v1'

export function checkWasm(runtime) {
  if (!runtime) return false
  // WASM module exporting a function named test that returns the integer 42.
  const bytes = new Uint8Array([
    0, 97, 115, 109, 1, 0, 0, 0,
    1, 5, 1, 96, 0, 1, 127,
    3, 2, 1, 0,
    7, 8, 1, 4, 116, 101, 115, 116, 0, 0,
    10, 6, 1, 4, 0, 65, 42, 11,
  ])
  try {
    const module = new runtime.Module(bytes)
    return new runtime.Instance(module).exports.test() === 42
  } catch (_) {
    return false
  }
}
