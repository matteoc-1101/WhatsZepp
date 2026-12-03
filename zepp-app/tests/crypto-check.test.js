import { test } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { checkCrypto } from '../app-side/crypto-check.js'

test('esegue i cinque controlli Web Crypto con risultati verificabili', async () => {
  assert.deepEqual(await checkCrypto(webcrypto), { sha256: true, hmac: true, gcm: true, cbc: true, ctr: true })
})

test('segnala ogni primitiva assente senza interrompere la diagnostica', async () => {
  assert.deepEqual(await checkCrypto(undefined), { sha256: false, hmac: false, gcm: false, cbc: false, ctr: false })
})
