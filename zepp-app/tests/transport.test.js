import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkTransport } from '../app-side/transport.js'

test('invia una frase diagnostica e chiude il socket dopo l’eco', async () => {
  let closed = false
  class Socket {
    constructor(url) {
      assert.equal(url, 'wss://ws.postman-echo.com/raw')
      queueMicrotask(() => this.onopen())
    }
    send(message) {
      assert.equal(message, 'WhatsZepp transport test')
      this.onmessage({ data: message })
    }
    close() {
      closed = true
      this.onclose()
    }
  }
  assert.equal(await checkTransport(Socket), 'ok')
  assert.equal(closed, true)
})

test('distingue assenza del runtime, timeout ed errore di connessione', async () => {
  let closed = false
  class IdleSocket {
    close() { closed = true }
  }
  class BrokenSocket {
    constructor() { throw new Error('Connection refused') }
  }
  assert.equal(await checkTransport(undefined), 'unavailable')
  assert.equal(await checkTransport(IdleSocket, 10), 'timeout')
  assert.equal(closed, true)
  assert.equal(await checkTransport(BrokenSocket), 'connection-error')
})

test('verifica due frame binari distinti sullo stesso socket', async () => {
  const payloads = []
  class BinarySocket {
    constructor() { queueMicrotask(() => this.onopen()) }
    send(payload) {
      assert.equal(this.binaryType, 'arraybuffer')
      assert.ok(payload instanceof ArrayBuffer)
      payloads.push([...new Uint8Array(payload)])
      this.onmessage({ data: payload.slice(0) })
    }
    close() {}
  }
  assert.equal(await checkTransport(BinarySocket, 100, 5), 'ok')
  assert.deepEqual(payloads, [[0, 19, 128, 255], [255, 128, 19, 0]])
})

test('distingue una risposta testuale inattesa al primo frame binario', async () => {
  class WrongFormat {
    constructor() { queueMicrotask(() => this.onopen()) }
    send() { this.onmessage({ data: 'wrong format' }) }
    close() {}
  }
  assert.equal(await checkTransport(WrongFormat, 100, 5), 'binary-mismatch')
})
