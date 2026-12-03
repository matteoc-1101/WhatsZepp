const abc = new Uint8Array([97, 98, 99])
const hex = bytes => Array.from(new Uint8Array(bytes), byte => ('0' + byte.toString(16)).slice(-2)).join('')

async function aesRoundTrip(subtle, name, parameters) {
  const key = await subtle.importKey('raw', new Uint8Array(32), { name }, false, ['encrypt', 'decrypt'])
  const ciphertext = await subtle.encrypt({ name, ...parameters }, key, abc)
  const plaintext = await subtle.decrypt({ name, ...parameters }, key, ciphertext)
  return hex(plaintext) === '616263'
}

export async function checkCrypto(api) {
  const subtle = api && api.subtle
  const checks = {
    sha256: async () => hex(await subtle.digest('SHA-256', abc)) ===
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    hmac: async () => {
      const key = await subtle.importKey('raw', new Uint8Array([107, 101, 121]),
        { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
      return hex(await subtle.sign('HMAC', key, abc)) ===
        '9c196e32dc0175f86f4b1cb89289d6619de6bee699e4c378e68309ed97a1a6ab'
    },
    gcm: () => aesRoundTrip(subtle, 'AES-GCM', { iv: new Uint8Array(12), additionalData: abc }),
    cbc: () => aesRoundTrip(subtle, 'AES-CBC', { iv: new Uint8Array(16) }),
    ctr: () => aesRoundTrip(subtle, 'AES-CTR', { counter: new Uint8Array(16), length: 64 }),
  }
  const result = {}
  await Promise.all(Object.keys(checks).map(async name => {
    try {
      result[name] = Boolean(subtle && await checks[name]())
    } catch (_) {
      result[name] = false
    }
  }))
  return result
}
