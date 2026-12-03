import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { runStorageProbe } from '../shared/storage-probe.js'

const storeFor = map => ({
  getItem: name => map.get(name),
  setItem: (name, value) => map.set(name, value),
  removeItem: name => map.delete(name),
})

test('rilegge il record con un nuovo adattatore e rifiuta la chiave errata', async () => {
  const disk = new Map()
  assert.equal(await runStorageProbe(storeFor(disk), webcrypto, 'read'), 'missing')
  assert.equal(await runStorageProbe(storeFor(disk), webcrypto, 'write'), 'written')
  const [saved] = disk.values()
  assert.ok(!saved.includes('575a50010080ff'))
  assert.equal(await runStorageProbe(storeFor(disk), webcrypto, 'read'), 'verified')
  assert.equal(await runStorageProbe(storeFor(disk), webcrypto, 'write'), 'written')
  assert.notEqual([...disk.values()][0], saved)
  assert.equal(await runStorageProbe(storeFor(disk), webcrypto, 'clear'), 'cleared')
  assert.equal(disk.size, 0)
})

test('rileva un record alterato e segnala un runtime mancante', async () => {
  const disk = new Map()
  const store = storeFor(disk)
  await runStorageProbe(store, webcrypto, 'write')
  const [slot, saved] = [...disk.entries()][0]
  const record = JSON.parse(saved)
  record.cipher = (record.cipher[0] === '0' ? '1' : '0') + record.cipher.slice(1)
  disk.set(slot, JSON.stringify(record))
  assert.equal(await runStorageProbe(store, webcrypto, 'read'), 'invalid-record')
  assert.equal(await runStorageProbe(undefined, webcrypto, 'read'), 'unavailable')
})
