import makeWASocket, { createAuthenticationState } from '@oxidezap/baileyrs/host'
import { atomicCallbacks } from '@oxidezap/baileyrs/lib/Utils/atomic-store.js'
import wasm from '@oxidezap/baileyrs/wasm'
import { initSync } from '@oxidezap/whatsapp-rust-bridge/host'

const host = globalThis.AndroidBridge
const logger = { level: 'silent', child: () => logger, trace() {}, debug() {}, info() {}, warn() {}, error() {}, fatal() {} }
let socket, store, opening = false, initialized = false
let retryTimer
let restartUsed = false
let reconnectAttempts = 0
let phone
const contactNames = new Map()
const earlyReceipts = new Map()
let recent = new Map()
const rowKey = (namespace, key) => JSON.stringify([namespace, key])

function encodeBytes(bytes) {
  let binary = ''
  for (let at = 0; at < bytes.length; at += 8192) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 8192))
  }
  return btoa(binary)
}

function openStore() {
  const snapshot = host.readSession()
  if (typeof snapshot !== 'string') throw new Error('Unreadable archive')
  let rows = new Map(JSON.parse(snapshot).map(([id, value]) => {
    if (typeof id !== 'string' || typeof value !== 'string') throw new Error('Invalid archive')
    return [id, Uint8Array.from(atob(value), character => character.charCodeAt(0))]
  }))
  let pending = Promise.resolve()
  let failure
  const transaction = change => {
    const operation = pending.then(() => {
      if (failure) throw failure
      const updated = new Map(rows)
      change(updated)
      const serialized = JSON.stringify(Array.from(updated, ([id, value]) => [id, encodeBytes(value)]))
      if (!host.commitSession(serialized)) throw new Error('Archive commit failed')
      rows = updated
    })
    pending = operation.catch(error => { failure = error })
    return operation
  }
  return {
    ...atomicCallbacks(transaction),
    async get(namespace, key) {
      await pending
      if (failure) throw failure
      return rows.get(rowKey(namespace, key))?.slice() ?? null
    },
    set(namespace, key, value) {
      const copy = Uint8Array.from(value)
      return transaction(next => next.set(rowKey(namespace, key), copy))
    },
    delete: (namespace, key) => transaction(next => next.delete(rowKey(namespace, key))),
    async flush() { await pending; if (failure) throw failure },
  }
}

function restoreInbox() {
  try {
    const saved = JSON.parse(host.restoreSnapshot() || '{}')
    for (const chat of saved.chats || []) {
      const items = (saved.messages?.[chat.id] || []).map(row => [row.id, row])
      recent.set(chat.id, { name: chat.name, whatsappName: chat.whatsappName, phoneJid: chat.phoneJid, timestamp: chat.timestamp, unread: chat.unread || 0, items: new Map(items) })
    }
    if (recent.size) host.publishSnapshot(JSON.stringify(saved))
  } catch (_) {}
}

function phoneJid(value) {
  if (typeof value !== 'string') return undefined
  const number = /^(\d+)(?::\d+)?@s\.whatsapp\.net$/.exec(value)?.[1]
  return number ? number + '@s.whatsapp.net' : undefined
}

function updateContacts(contacts) {
  for (const contact of contacts || []) {
    const ids = [contact.id, contact.lid, contact.phoneNumber].filter(id => typeof id === 'string')
      .map(id => /^\d+$/.test(id) ? id + '@s.whatsapp.net' : id.replace(/:\d+@/, '@'))
    const update = {}
    for (const key of ['name', 'verifiedName', 'notify']) {
      if (typeof contact[key] === 'string') update[key] = contact[key].trim().slice(0, 100)
    }
    if (!Object.keys(update).length) continue
    const details = Object.assign({}, ...ids.map(id => contactNames.get(id)), update)
    for (const id of ids) contactNames.set(id, details)
  }
}

function updateReceipts(updates, statusFor) {
  let changed = false
  for (const update of updates) {
    const { remoteJid, id, participant } = update.key
    // Group receipts are per participant. Only a message-level update can mark the group bubble.
    if (participant) continue
    const status = statusFor(update)
    if (!id || !Number.isInteger(status) || status < 2 || status > 5) continue
    // Companion receipts and the stored conversation can use different JID forms for the same stanza.
    const row = recent.get(remoteJid)?.items.get(id)
      || [...recent.values()].map(chat => chat.items.get(id)).find(message => message?.fromMe)
    if (row?.fromMe && status > (row.status || 0)) {
      row.status = status
      changed = true
    } else if (!row) {
      earlyReceipts.set(id, Math.max(status, earlyReceipts.get(id) || 0))
      if (earlyReceipts.size > 200) earlyReceipts.delete(earlyReceipts.keys().next().value)
    }
  }
  if (changed) ingest([])
}

function ingest(messages, metadata = [], live = false) {
  for (const { id, name, displayName, conversationTimestamp, pnJid, unreadCount } of metadata) {
    if (typeof id !== 'string' || !/@(s\.whatsapp\.net|lid|g\.us)$/.test(id)) continue
    const chat = recent.get(id) || { name: id.split('@')[0], timestamp: 0, items: new Map() }
    chat.phoneJid = phoneJid(pnJid) || chat.phoneJid
    if (Number.isInteger(unreadCount) && unreadCount >= 0) chat.unread = unreadCount
    const title = displayName || name
    if (typeof title === 'string' && title.trim()) chat.name = title.trim().slice(0, 100)
    const timestamp = Number(conversationTimestamp)
    if (Number.isSafeInteger(timestamp)) chat.timestamp = Math.max(chat.timestamp || 0, timestamp)
    recent.set(id, chat)
  }
  for (const message of messages || []) {
    const jid = message.key?.remoteJid
    const id = message.key?.id
    const content = message.message?.ephemeralMessage?.message ?? message.message
    const text = content?.conversation ?? content?.extendedTextMessage?.text
      ?? (content?.imageMessage ? content.imageMessage.caption || 'Foto'
        : content?.videoMessage ? content.videoMessage.caption || 'Video'
          : content?.audioMessage ? 'Audio'
            : content?.stickerMessage ? 'Sticker'
              : content?.locationMessage || content?.liveLocationMessage ? 'Posizione'
                : content?.documentMessage ? content.documentMessage.fileName || 'Documento' : undefined)
    if (!id || !jid || !/@(s\.whatsapp\.net|lid|g\.us)$/.test(jid) || typeof text !== 'string' || !text.trim()) continue
    const fromMe = Boolean(message.key.fromMe)
    const previous = recent.get(jid)
    const name = !fromMe && !jid.endsWith('@g.us') ? message.pushName : undefined
    const chat = previous || { name: jid.split('@')[0], items: new Map() }
    chat.phoneJid = phoneJid(message.key.remoteJidAlt) || chat.phoneJid
    if (typeof name === 'string' && name.trim()) chat.name = name.trim().slice(0, 100)
    const timestamp = Number(message.messageTimestamp || 0)
    const oldStatus = chat.items.get(id)?.status || 0
    const alreadyKnown = chat.items.has(id)
    if (live && !fromMe && !alreadyKnown) chat.unread = (chat.unread || 0) + 1
    const image = content?.imageMessage || content?.audioMessage
    const media = image?.directPath && image.mediaKey && image.fileSha256 && image.fileEncSha256
      ? { kind: content?.audioMessage ? 'audio' : 'image', directPath: image.directPath, url: image.url || '', fileLength: Number(image.fileLength || 0),
        thumbnail: image.jpegThumbnail?.length <= 12000 && image.jpegThumbnail?.length
          ? btoa(String.fromCharCode(...image.jpegThumbnail)) : undefined,
        mediaKey: Array.from(image.mediaKey), fileSha256: Array.from(image.fileSha256), fileEncSha256: Array.from(image.fileEncSha256) }
      : chat.items.get(id)?.media
    const status = fromMe ? Math.max(oldStatus, earlyReceipts.get(id) || 0,
      Number.isInteger(message.status) ? message.status : 0) : undefined
    earlyReceipts.delete(id)
    chat.items.set(id, { id, sender: fromMe ? 'Tu' : (typeof message.pushName === 'string' ? message.pushName : chat.name).slice(0, 100),
      text: text.slice(0, 1024), fromMe, status, media, seen: chat.items.get(id)?.seen,
      participant: message.key.participant,
      timestamp: Number.isSafeInteger(timestamp) ? timestamp : 0 })
    if (chat.items.size > 50) {
      const oldest = [...chat.items.values()].reduce((a, b) => a.timestamp <= b.timestamp ? a : b)
      chat.items.delete(oldest.id)
    }
    chat.timestamp = Math.max(chat.timestamp || 0, Number.isSafeInteger(timestamp) ? timestamp : 0)
    recent.set(jid, chat)
  }
  const chats = []
  const byChat = Object.create(null)
  const ordered = [...recent].sort((a, b) => b[1].timestamp - a[1].timestamp)
  for (const [id] of ordered.slice(50)) recent.delete(id)
  for (const [id, chat] of ordered.slice(0, 50)) {
    const records = [...chat.items.values()].sort((a, b) => a.timestamp - b.timestamp)
    const last = records[records.length - 1]
    byChat[id] = records.map(row => ({ ...row, text: row.text.slice(0, 500) }))
    const details = contactNames.get(id) || contactNames.get(chat.phoneJid)
    if (details) chat.whatsappName = details.name || details.verifiedName || details.notify
    chats.push({ id, name: chat.whatsappName || chat.name, whatsappName: chat.whatsappName,
      lastMessage: last?.text.slice(0, 150) || '', timestamp: chat.timestamp,
      unread: chat.unread || 0,
      ...(chat.phoneJid ? { phoneJid: chat.phoneJid } : {}) })
  }
  host.publishSnapshot(JSON.stringify({ chats: chats.sort((a, b) => b.timestamp - a.timestamp), messages: byChat }))
}

async function open(number) {
  if (opening || socket) return
  clearTimeout(retryTimer)
  if (number) { phone = number; restartUsed = false }
  opening = true
  host.publishState('connecting', null)
  try {
    try {
      if (!initialized) {
        initSync({ module: wasm })
        initialized = true
      }
    } catch (_) {
      host.publishState('engine_error', null)
      return
    }
    let auth
    try {
      if (!store) {
        store = openStore()
        restoreInbox()
      }
      auth = await createAuthenticationState(store)
    } catch (_) {
      host.publishState('session_error', null)
      return
    }
    if (!auth.creds.registered && !phone) {
      host.publishState('number_required', null)
      return
    }
    const current = makeWASocket({ auth, logger, version: __WA_VERSION__ })
    socket = current
    let pairing = false
    current.ev.on('connection.update', update => {
      if (socket !== current) return
      if (update.connection === 'open') {
        phone = undefined
        restartUsed = false
        reconnectAttempts = 0
        host.publishState('connected', null)
      } else if (update.connection === 'close') {
        socket = undefined
        host.publishState('disconnected', null)
        const code = update.lastDisconnect?.error?.output?.statusCode
        if (code === 515 && auth.creds.registered && !restartUsed) {
          restartUsed = true
          retryTimer = setTimeout(() => open(null), 1200)
        } else if (auth.creds.registered && [408, 428, 503].includes(code) && reconnectAttempts < 5) {
          const delay = 2000 * 2 ** reconnectAttempts++
          retryTimer = setTimeout(() => open(null), delay)
        }
      } else if (update.qr && !pairing && phone && !auth.creds.registered) {
        pairing = true
        current.requestPairingCode(phone).then(
          code => { if (socket === current) host.publishState('pairing', code) },
          () => { if (socket === current) host.publishState('pairing_error', null) },
        )
      } else if (update.connection === 'connecting' && auth.creds.registered) {
        host.publishState('connecting', null)
      }
    })
    current.ev.on('messages.upsert', ({ messages, type }) => {
      if (socket === current) ingest(messages.filter(message => !pendingVoice.has(message.key?.id)), [], type === 'notify')
    })
    current.ev.on('messaging-history.set', ({ chats, contacts, messages, lidPnMappings = [] }) => {
      if (socket !== current) return
      updateContacts(contacts)
      const byLid = new Map(lidPnMappings.map(({ lid, pn }) => [lid, pn]))
      ingest(messages, (chats || []).map(chat => ({ ...chat, pnJid: chat.pnJid || byLid.get(chat.id) })))
    })
    current.ev.on('chats.upsert', chats => { if (socket === current) ingest([], chats) })
    current.ev.on('chats.update', chats => { if (socket === current) ingest([], chats) })
    current.ev.on('messages.update', updates => {
      if (socket === current) updateReceipts(updates, entry => entry.update.status)
    })
    current.ev.on('message-receipt.update', updates => {
      if (socket === current) updateReceipts(updates, ({ key, receipt }) => key.remoteJid?.endsWith('@g.us')
        ? undefined : receipt.readTimestamp || receipt.playedTimestamp ? 4 : receipt.receiptTimestamp ? 3 : undefined)
    })
    for (const event of ['contacts.upsert', 'contacts.update']) {
      current.ev.on(event, contacts => {
        if (socket !== current) return
        updateContacts(contacts)
        if (recent.size) ingest([])
      })
    }
    current.ev.on('lid-mapping.update', ({ lid, pn }) => {
      if (socket === current && recent.has(lid)) ingest([], [{ id: lid, pnJid: pn }])
    })
  } catch (_) {
    host.publishState('engine_error', null)
  } finally {
    opening = false
  }
}
const pendingVoice = new Set()
async function sendVoice(current, chatId, content, id) {
  const messageId = id.replace(/-/g, '').slice(0, 20).toUpperCase()
  pendingVoice.add(messageId)
  let resolveAck
  const ack = new Promise(resolve => { resolveAck = resolve })
  const listener = ({ attrs }) => {
    if (attrs?.id === messageId) resolveAck(!attrs.error)
  }
  const event = 'CB:ack,class:message'
  current.ws.on(event, listener)
  let timer
  try {
    const result = await current.sendMessage(chatId, content, { messageId })
    const timeout = new Promise(resolve => { timer = setTimeout(() => resolve(false), 12000) })
    return await Promise.race([ack, timeout]) ? result : null
  } finally {
    clearTimeout(timer)
    current.ws.off(event, listener)
    pendingVoice.delete(messageId)
  }
}
async function send({ id, chatId, text, latitude, longitude, media, mime, kind }) {
  try {
    let content = latitude === undefined ? { text }
      : { location: { degreesLatitude: latitude, degreesLongitude: longitude } }
    if (media) {
      content = { [kind]: Uint8Array.from(atob(media), character => character.charCodeAt(0)), mimetype: mime }
      if (kind === 'audio' && mime === 'audio/ogg') {
        content.ptt = true
        content.mimetype = 'audio/ogg; codecs=opus'
      }
    }
    const result = kind === 'audio' && socket?.ws ? await sendVoice(socket, chatId, content, id)
      : await socket?.sendMessage(chatId, content)
    if (result?.message && result.key?.fromMe) ingest([{ ...result, status: Math.max(2, result.status || 0) }])
    host.sent(id, Boolean(result?.key?.id))
  } catch (_) {
    host.sent(id, false)
  }
}
globalThis.WhatsZepp = {
  async markRead({ chatId, messageIds }) {
    const chat = recent.get(chatId)
    if (!socket || !chat) return
    const keys = messageIds.flatMap(id => {
      const row = chat.items.get(id)
      return row && !row.fromMe && (!chatId.endsWith('@g.us') || row.participant)
        ? [{ remoteJid: chatId, id, fromMe: false, participant: row.participant }] : []
    })
    if (keys.length) {
      try { await socket.readMessages(keys) } catch (_) { return }
      let count = 0
      for (const { id } of keys) {
        const row = chat.items.get(id)
        if (row && !row.seen) { row.seen = true; count++ }
      }
      chat.unread = Math.max(0, (chat.unread || 0) - count)
      ingest([])
    }
  },
  async react({ id, chatId, messageId, text }) {
    let success = false
    try {
      const row = recent.get(chatId)?.items.get(messageId)
      if (row && socket) {
        const key = { remoteJid: chatId, id: messageId, fromMe: row.fromMe, participant: row.participant }
        success = Boolean((await socket.sendMessage(chatId, { react: { key, text } }))?.key?.id)
      }
    } finally { host.sent(id, success) }
  },
  async photo({ id, chatId, messageId, small, audio = false }) {
    let encoded
    try {
      const media = recent.get(chatId)?.items.get(messageId)?.media
      if (audio !== (media?.kind === 'audio')) throw new Error('Unexpected media')
      if (small && media?.thumbnail) {
        encoded = media.thumbnail
      } else if (media && media.fileLength >= 0 && media.fileLength <= (audio ? 400_000 : 8_000_000)) {
        const imageMessage = { ...media, mediaKey: Uint8Array.from(media.mediaKey),
          fileSha256: Uint8Array.from(media.fileSha256), fileEncSha256: Uint8Array.from(media.fileEncSha256) }
        const bytes = await socket?.downloadMedia({ key: { id: messageId, remoteJid: chatId },
          message: { [audio ? 'audioMessage' : 'imageMessage']: imageMessage } }, 'buffer')
        if (bytes && bytes.length <= (audio ? 400_000 : 8_000_000)) encoded = encodeBytes(bytes)
      }
    } catch (_) {}
    if (!audio) encoded ||= recent.get(chatId)?.items.get(messageId)?.media?.thumbnail
    host.photoResult(id, encoded || null)
  },
  async avatar({ id, chatId }) {
    const current = socket
    const chat = recent.get(chatId)
    let alternate = chat?.phoneJid
    if (!alternate && current && chatId.endsWith('@lid')) {
      try { alternate = phoneJid(await current.waClient?.pnForLid(chatId)) } catch (_) {}
      if (alternate && chat) {
        chat.phoneJid = alternate
        if (contactNames.has(alternate)) ingest([])
      }
    }
    if (current && chat && !chat.whatsappName && /^\+?\d+(?:-\d+)?$/.test(chat.name)) {
      const details = chatId.endsWith('@g.us')
        ? current.groupMetadata(chatId).then(group => group.subject)
        : current.fetchUserInfo(alternate || chatId).then(results => Object.values(results)[0]?.verifiedName)
      details.then(name => {
        if (socket === current && name) {
          updateContacts([{ id: chatId, verifiedName: name }])
          ingest([])
        }
      }).catch(() => {})
    }
    const ids = [...new Set([chatId, alternate].filter(Boolean))]
    const candidates = await Promise.all(ids.map(async jid => {
      try { return await current?.profilePictureUrl(jid, 'preview', 1800) } catch (_) { return undefined }
    }))
    const url = candidates.find(Boolean)
    host.avatarResult(id, url || null)
  },
  open(number) {
    if (!socket && !opening) reconnectAttempts = 0
    return open(number)
  },
  send,
}
host.ready();
