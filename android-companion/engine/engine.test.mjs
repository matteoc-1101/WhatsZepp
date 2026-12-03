import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { EventEmitter } from 'node:events'
import { atomicCallbacks } from '@oxidezap/baileyrs/lib/Utils/atomic-store.js'

test('links by code and emits bounded chat and message DTOs using a fake socket', async () => {
  const handlers = new Map()
  const states = []
  const sent = []
  const ws = new EventEmitter()
  let rejectVoice = false
  const committed = []
  const reads = []
  const context = {
    initSync() {}, wasm: new Uint8Array(), __WA_VERSION__: [2, 3000, 1],
    createAuthenticationState: async store => {
      await store.set('device', 'test', Uint8Array.of(9))
      return { creds: { registered: false } }
    },
    atomicCallbacks, setTimeout, clearTimeout, btoa, atob,
    makeWASocket: () => ({
      ws,
      ev: { on(event, handler) { handlers.set(event, handler) } },
      async readMessages(keys) { reads.push(...JSON.parse(JSON.stringify(keys))) },
      async downloadMedia(message, mode) {
        assert.equal(mode, 'buffer')
        assert.equal(message.message.imageMessage.directPath, '/fixture')
        assert.equal(message.message.imageMessage.mediaKey[0], 9)
        return new TextEncoder().encode('image fixture')
      },
      async requestPairingCode(number) { assert.equal(number, '391234567890'); return 'ABCD1234' },
      async sendMessage(jid, body, options) {
        sent.push([jid, JSON.parse(JSON.stringify(body))])
        if (options?.messageId) {
          ws.emit('CB:ack,class:message', { attrs: { id: options.messageId, error: rejectVoice ? '500' : undefined } })
        }
        return { key: { id: 'ack' } }
      },
    }),
    AndroidBridge: {
      ready() {}, readSession: () => '[]', restoreSnapshot: () => '{}',
      commitSession(value) { committed.push(value); return true },
      publishState(phase, code) { states.push([phase, code]) },
      publishSnapshot(json) { context.snapshot = JSON.parse(json) },
      sent(id, success) { context.result = [id, success] },
      photoResult(id, data) { context.photo = [id, data] },
    },
  }
  const source = readFileSync(new URL('./entry.mjs', import.meta.url), 'utf8').replace(/^import .*$/gm, '')
  runInNewContext(source, context)
  await context.WhatsZepp.open('391234567890')
  handlers.get('connection.update')({ qr: 'synthetic-only' })
  await new Promise(resolve => setImmediate(resolve))
  assert.deepEqual(states.at(-1), ['pairing', 'ABCD1234'])
  handlers.get('connection.update')({ connection: 'open' })
  assert.deepEqual(states.at(-1), ['connected', null])
  const jid = '391234567890@s.whatsapp.net'
  handlers.get('messages.upsert')({ type: 'notify', messages: [{
    key: { remoteJid: jid, id: 'event-1' }, pushName: 'Demo',
    message: { conversation: 'Hello' }, messageTimestamp: 123,
  }] })
  assert.equal(context.snapshot.chats[0].lastMessage, 'Hello')
  assert.equal(context.snapshot.messages[jid][0].timestamp, 123)
  assert.equal(context.snapshot.chats[0].unread, 1)
  await context.WhatsZepp.markRead({ chatId: jid, messageIds: ['event-1', 'unknown'] })
  assert.deepEqual(reads, [{ remoteJid: jid, id: 'event-1', fromMe: false }])
  assert.equal(context.snapshot.chats[0].unread, 0)
  await context.WhatsZepp.react({ id: 'reaction-request', chatId: jid, messageId: 'event-1', text: '👍' })
  assert.deepEqual(sent.pop(), [jid, { react: { key: { remoteJid: jid, id: 'event-1', fromMe: false }, text: '👍' } }])
  assert.deepEqual(context.result, ['reaction-request', true])
  handlers.get('messaging-history.set')({
    chats: [{ id: '123-456@g.us', displayName: 'Gruppo', conversationTimestamp: 124 },
      { id: '555@lid', conversationTimestamp: 122 }],
    lidPnMappings: [{ lid: '555@lid', pn: '391234567890@s.whatsapp.net' }],
    messages: [],
  })
  assert.equal(context.snapshot.chats[0].name, 'Gruppo')
  assert.equal(context.snapshot.chats[0].lastMessage, '')
  assert.equal(context.snapshot.chats.find(chat => chat.id === '555@lid').phoneJid, '391234567890@s.whatsapp.net')
  handlers.get('contacts.upsert')([{ id: jid, name: 'Nome WhatsApp' }])
  assert.equal(context.snapshot.chats.find(chat => chat.id === '555@lid').name, 'Nome WhatsApp')
  const key = { remoteJid: jid, id: 'outgoing', fromMe: true }
  handlers.get('messages.upsert')({ messages: [{ key, status: 2, message: { conversation: 'Test' }, messageTimestamp: 125 }] })
  const status = () => context.snapshot.messages[jid].find(message => message.id === key.id).status
  assert.equal(status(), 2)
  handlers.get('message-receipt.update')([{ key, receipt: { receiptTimestamp: 126 } }])
  assert.equal(status(), 3)
  handlers.get('message-receipt.update')([{ key, receipt: { readTimestamp: 127 } }])
  assert.equal(status(), 4)
  handlers.get('messages.upsert')({ messages: [{
    key: { remoteJid: jid, id: 'photo-test' },
    message: { imageMessage: { directPath: '/fixture', fileLength: 13,
      mediaKey: [9], fileSha256: [8], fileEncSha256: [7] } },
    messageTimestamp: 128,
  }] })
  await context.WhatsZepp.photo({ id: 'photo-request', chatId: jid, messageId: 'photo-test' })
  assert.deepEqual(context.photo, ['photo-request', Buffer.from('image fixture').toString('base64')])
  handlers.get('messages.update')([{ key, update: { status: 2 } }])
  assert.equal(status(), 4)
  assert.equal(JSON.parse(committed[0])[0][1], 'CQ==')
  await context.WhatsZepp.send({ id: '1', chatId: jid, text: 'Reply' })
  assert.deepEqual(sent, [[jid, { text: 'Reply' }]])
  assert.deepEqual(context.result, ['1', true])
  await context.WhatsZepp.send({ id: '2', chatId: jid, latitude: 0, longitude: 10 })
  assert.deepEqual(sent.at(-1), [jid, { location: { degreesLatitude: 0, degreesLongitude: 10 } }])
  assert.deepEqual(context.result, ['2', true])
  await context.WhatsZepp.send({ id: '3', chatId: jid, kind: 'audio', media: 'T2dnUw==', mime: 'audio/ogg' })
  assert.deepEqual(sent.at(-1), [jid, {
    audio: { 0: 79, 1: 103, 2: 103, 3: 83 }, mimetype: 'audio/ogg; codecs=opus', ptt: true,
  }])
  assert.deepEqual(context.result, ['3', true])
  rejectVoice = true
  await context.WhatsZepp.send({ id: '4', chatId: jid, kind: 'audio', media: 'T2dnUw==', mime: 'audio/ogg' })
  assert.deepEqual(context.result, ['4', false])
})

test('loads the real embedded WASM when Android reports no saved account', async () => {
  let phase
  const context = {
    crypto, WebAssembly, TextEncoder, TextDecoder, btoa, atob, URL, setTimeout, clearTimeout,
    AndroidBridge: {
      ready() {}, readSession: () => '[]', restoreSnapshot: () => '{}',
      commitSession: () => true, publishState(value) { phase = value },
    },
  }
  const bundle = readFileSync(new URL('../app/build/generated/engine/engine.js', import.meta.url), 'utf8')
  runInNewContext(bundle, context)
  await context.WhatsZepp.open(null)
  assert.equal(phase, 'number_required')
})

