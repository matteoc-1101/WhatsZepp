export const STORAGE_PROBE = 'storage-probe-v1'

const slot = 'whatszepp-storage-probe-v1'
const rounds = 120000
const plain = new Uint8Array([87, 90, 80, 1, 0, 128, 255])
const testSecret = new Uint8Array([87, 90, 80, 45, 84, 69, 83, 84])
const wrongSecret = new Uint8Array([0])

function hex(bytes) {
  return Array.from(new Uint8Array(bytes), byte => ('0' + byte.toString(16)).slice(-2)).join('')
}

function bytes(value, length) {
  if (typeof value !== 'string' || value.length !== length * 2 || !/^[0-9a-f]+$/.test(value)) {
    throw new Error('Invalid storage record')
  }
  return new Uint8Array(value.match(/../g).map(pair => parseInt(pair, 16)))
}

async function derive(subtle, secret, salt, usage) {
  const material = await subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey'])
  return subtle.deriveKey({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' },
    material, { name: 'AES-GCM', length: 256 }, false, [usage])
}

export async function runStorageProbe(store, cryptoApi, operation) {
  if (!store || !cryptoApi || !cryptoApi.subtle || typeof cryptoApi.getRandomValues !== 'function') return 'unavailable'
  if (operation === 'clear') {
    store.removeItem(slot)
    return store.getItem(slot) ? 'storage-error' : 'cleared'
  }
  const subtle = cryptoApi.subtle
  if (operation === 'write') {
    const salt = cryptoApi.getRandomValues(new Uint8Array(16))
    const iv = cryptoApi.getRandomValues(new Uint8Array(12))
    const key = await derive(subtle, testSecret, salt, 'encrypt')
    const cipher = await subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
    const serialized = JSON.stringify({ version: 1, salt: hex(salt), iv: hex(iv), cipher: hex(cipher) })
    store.setItem(slot, serialized)
    return store.getItem(slot) === serialized ? 'written' : 'storage-error'
  }
  if (operation !== 'read') return 'invalid'
  const stored = store.getItem(slot)
  if (!stored) return 'missing'
  if (typeof stored !== 'string' || stored.length > 256) return 'invalid-record'
  let salt, iv, cipher
  try {
    const record = JSON.parse(stored)
    if (record.version !== 1) return 'invalid-record'
    salt = bytes(record.salt, 16)
    iv = bytes(record.iv, 12)
    cipher = bytes(record.cipher, plain.byteLength + 16)
  } catch (_) {
    return 'invalid-record'
  }
  const key = await derive(subtle, testSecret, salt, 'decrypt')
  let restored
  try {
    restored = await subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher)
  } catch (_) {
    return 'invalid-record'
  }
  if (hex(restored) !== hex(plain)) return 'invalid-record'
  const wrong = await derive(subtle, wrongSecret, salt, 'decrypt')
  try {
    await subtle.decrypt({ name: 'AES-GCM', iv }, wrong, cipher)
    return 'wrong-key-accepted'
  } catch (_) {
    return 'verified'
  }
}
