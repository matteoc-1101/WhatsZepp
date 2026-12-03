import { BaseSideService } from '@zeppos/zml/base-side'
import { PROBE, TRANSPORT, TRANSPORT_STATUS, runtimeCapabilities } from '../shared/probe.js'
import { checkTransport } from './transport.js'
import { checkCrypto } from './crypto-check.js'
import { STORAGE_PROBE, runStorageProbe } from '../shared/storage-probe.js'
import { locale, replyKeys } from '../shared/preferences.js'
import { imageChunkSize, voiceChunkBytes, voiceChunkLimit } from '../shared/media-transfer.js'

let current
let runId = 0
let storagePending = false
let companionCheck
let voiceUpload
const imageTransfers = new Map()
let chatPageSnapshot

const companionUrl = 'http://127.0.0.1:8080'
const companionTokenKey = 'whatszepp.companion.token'
const companionMethods = ['COMPANION_STATUS', 'GET_CHATS', 'GET_MESSAGES', 'SEND_MSG',
  'GET_GALLERY', 'GET_GALLERY_PREVIEW', 'SEND_MEDIA', 'MEDIA_RESULT', 'VOICE_CHUNK', 'SEND_VOICE', 'GET_AVATAR',
  'GET_IMAGE', 'GET_AUDIO', 'IMAGE_CHUNK', 'MARK_READ', 'REACT']

async function requestCompanion(method, params) {
  const store = typeof settings === 'undefined' ? undefined : settings.settingsStorage
  const token = store?.getItem(companionTokenKey)
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return { error: 'companion-token-required' }
  }

  const limit = Number.isInteger(params.limit) ? Math.max(1, Math.min(12, params.limit)) : 8
  const offset = Number.isInteger(params.offset) ? Math.max(0, Math.min(50, params.offset)) : 0
  const chatPage = (rows, start) => ({
    more: rows.length > start + limit,
    items: rows.slice(start, start + limit).map(({ id, name, lastMessage, timestamp, hasAvatar, unread }) =>
      ({ id, name: name.slice(0, 64), lastMessage: lastMessage.slice(0, 90), timestamp, hasAvatar: Boolean(hasAvatar), unread })),
  })
  if (method === 'GET_CHATS' && offset && chatPageSnapshot?.expires > Date.now()) {
    return chatPage(chatPageSnapshot.rows, offset)
  }
  const { chatId, text, latitude, longitude } = params
  if (method === 'IMAGE_CHUNK') {
    const imageTransfer = imageTransfers.get(params.id)
    if (!imageTransfer || imageTransfer.expires < Date.now()
      || !Number.isInteger(params.offset) || params.offset < 0 || params.offset >= imageTransfer.data.length) {
      return { error: 'image-transfer-lost' }
    }
    const data = imageTransfer.data.slice(params.offset, params.offset + imageChunkSize)
    imageTransfer.expires = Date.now() + 180000
    return { data }
  }
  if (method === 'VOICE_CHUNK') {
    const { uploadId, index, chunk } = params
    if (typeof uploadId !== 'string' || typeof chunk !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(chunk)
      || chunk.length > voiceChunkBytes * 4 / 3 || !Number.isInteger(index) || index < 0 || index >= voiceChunkLimit) {
      return { error: 'invalid-media' }
    }
    if (index === 0 && (voiceUpload?.id !== uploadId || voiceUpload.expires < Date.now())) {
      voiceUpload = { id: uploadId, chunks: [], expires: Date.now() + 180000 }
    }
    if (voiceUpload?.id !== uploadId || voiceUpload.expires < Date.now()) return { error: 'voice-upload-lost' }
    if (voiceUpload.chunks[index] === chunk) return { success: true }
    if (voiceUpload.chunks.length !== index) return { error: 'voice-upload-lost' }
    voiceUpload.chunks.push(chunk)
    voiceUpload.expires = Date.now() + 180000
    return { success: true }
  }
  const location = Number.isFinite(latitude) && Number.isFinite(longitude)
    && Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180
  if ((method === 'GET_MESSAGES' || method === 'SEND_MSG')
    && (typeof chatId !== 'string' || !chatId.trim() || chatId.length > 100)) {
    return { error: 'chat-id-required' }
  }
  if (method === 'SEND_MSG' && !location && (typeof text !== 'string' || !text.trim() || text.length > 2048)) {
    return { error: 'invalid-message' }
  }

  const headers = { Authorization: 'Bearer ' + token }
  const options = { method: 'GET', headers }
  let path = '/chats?limit=50'
  if (method === 'REACT') {
    path = '/react'
    options.method = 'POST'
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify({ chatId, messageId: params.messageId, text })
  } else if (method === 'MARK_READ') {
    if (typeof chatId !== 'string' || !Array.isArray(params.ids) || params.ids.length > 12) return { error: 'invalid-request' }
    path = '/read'
    options.method = 'POST'
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify({ chatId, ids: params.ids })
  } else if (method === 'GET_AUDIO') {
    path = '/audio?chatId=' + encodeURIComponent(chatId) + '&messageId=' + encodeURIComponent(params.messageId)
    if (params.container === 'ogg') path += '&container=ogg'
  } else if (method === 'GET_IMAGE') {
    path = typeof params.photo === 'string' && /^\d{1,19}$/.test(params.photo)
      ? '/image?photo=' + params.photo
      : '/image?chatId=' + encodeURIComponent(chatId) + '&messageId=' + encodeURIComponent(params.messageId)
    if (params.small) path += '&small=1'
  } else if (method === 'GET_AVATAR') {
    if (typeof chatId !== 'string' || chatId.length > 100) return { error: 'chat-id-required' }
    path = '/avatar?chatId=' + encodeURIComponent(chatId)
  } else if (method === 'GET_GALLERY_PREVIEW') {
    if (typeof params.id !== 'string' || !/^\d{1,19}$/.test(params.id)) return { error: 'id-required' }
    path = '/gallery-preview?id=' + params.id
  } else if (method === 'GET_GALLERY') {
    const page = Number.isInteger(params.offset) ? Math.max(0, Math.min(100000, params.offset)) : 0
    path = '/gallery?offset=' + page
  } else if (method === 'MEDIA_RESULT') {
    path = '/media-result?id=' + encodeURIComponent(params.id)
  } else if (method === 'SEND_MEDIA' || method === 'SEND_VOICE') {
    let payload
    if (method === 'SEND_VOICE') {
      if (voiceUpload?.id !== params.uploadId || voiceUpload.expires < Date.now()
        || voiceUpload.chunks.length !== params.count) return { error: 'voice-upload-lost' }
      payload = { chatId, kind: 'audio', audio: voiceUpload.chunks.join('') }
      voiceUpload = undefined
    } else {
      payload = { chatId, kind: params.kind, photo: params.photo }
    }
    path = '/media'
    options.method = 'POST'
    headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(payload)
  } else if (method === 'COMPANION_STATUS') {
    path = '/status'
  } else if (method === 'GET_MESSAGES') {
    path = '/messages?chatId=' + encodeURIComponent(chatId) + '&limit=' + limit
  } else if (method === 'SEND_MSG') {
    path = '/send'
    options.method = 'POST'
    options.headers['Content-Type'] = 'application/json'
    options.body = JSON.stringify(location ? { chatId, latitude, longitude } : { chatId, text })
  }

  let deadline
  try {
    const timeout = new Promise(resolve => {
      deadline = setTimeout(() => resolve(null), ['GET_IMAGE', 'GET_AUDIO'].includes(method) ? 16000 : ['SEND_MSG', 'REACT'].includes(method) ? 13500
        : method === 'GET_AVATAR' ? 5200 : 4000)
    })
    const response = await Promise.race([fetch({ url: companionUrl + path, ...options }), timeout])
    if (!response) return { error: 'companion-fetch-timeout' }
    let body = response.body
    if (typeof body === 'string') {
      try { body = JSON.parse(body) } catch (_) { body = null }
    }
    const status = Number(response.status ?? response.statusCode)
    if (method === 'COMPANION_STATUS' && typeof body?.connected === 'boolean') {
      return { connected: body.connected }
    }
    if (Array.isArray(body) && method === 'GET_MESSAGES') {
      return { items: body.slice(-limit).map(({ id, text, fromMe, timestamp, status, image, audio, sender }) =>
        ({ id, text, fromMe, timestamp, status, image, audio, sender: typeof sender === 'string' ? sender.slice(0, 48) : '' })) }
    }
    if (Array.isArray(body) && method === 'GET_CHATS') {
      chatPageSnapshot = { rows: body, expires: Date.now() + 30000 }
      return chatPage(body, offset)
    }
    if (typeof body?.error === 'string') return { error: body.error }
    if (method === 'MARK_READ' && body?.success === true) return { success: true }
    if (method === 'REACT' && typeof body?.success === 'boolean') return { success: body.success }
    if (['GET_IMAGE', 'GET_AUDIO'].includes(method) && typeof body?.preview === 'string' && body.preview.length <= 550000) {
      const id = String(++runId)
      if (imageTransfers.size >= 3) imageTransfers.delete(imageTransfers.keys().next().value)
      imageTransfers.set(id, { data: body.preview, expires: Date.now() + 180000 })
      return { id, size: body.preview.length, width: body.width, height: body.height }
    }
    if (method === 'GET_AVATAR' && body?.chatId === chatId) return { chatId, preview: body.preview || null, name: body.name?.slice(0, 64) }
    if (method === 'GET_GALLERY_PREVIEW' && body) return { preview: body.preview || null }
    if (method === 'GET_GALLERY' && Array.isArray(body?.items)) return { items: body.items }
    if ((method === 'SEND_MEDIA' || method === 'SEND_VOICE') && typeof body?.id === 'string') return { id: body.id }
    if (method === 'MEDIA_RESULT' && (body?.pending || typeof body?.success === 'boolean')) return body
    if (method === 'SEND_MSG' && typeof body?.success === 'boolean') return { success: body.success }
    if (status === 401) return { error: 'authentication-required' }
    if (status >= 400 && status <= 599) return { error: 'companion-http-' + status }
    if (method === 'GET_GALLERY') return { error: 'gallery-response' }
    return { error: 'companion-invalid-response' }
  } catch (error) {
    const reason = String(error?.message || error || '').toLowerCase()
    if (/cleartext|not permitted|unsupported protocol|blocked/.test(reason)) return { error: 'companion-http-blocked' }
    if (/refused|econnrefused/.test(reason)) return { error: 'companion-port-closed' }
    return { error: method === 'SEND_MSG' ? 'send-result-unavailable' : 'companion-fetch-failed' }
  } finally {
    clearTimeout(deadline)
  }
}

AppSideService(BaseSideService({
  onSettingsChange() {
    chatPageSnapshot = undefined
    // ZML calls this before starting messaging when Zepp launches us after a settings change.
    companionCheck = undefined
  },
  onRequest(request, reply) {
    const method = request && request.method
    if (method === 'GET_PREFERENCES') {
      const store = typeof settings === 'undefined' ? undefined : settings.settingsStorage
      reply(null, { replies: replyKeys.map(key => (store?.getItem(key) || '').slice(0, 100)) })
      return
    }
    if (method === 'PING_COMPANION_SIDE') {
      reply(null, { sideVersion: 34 })
      return
    }
    if (method === 'START_COMPANION_CHECK') {
      if (!companionCheck || companionCheck.result) {
        const check = { id: ++runId, result: null }
        companionCheck = check
        reply(null, { id: check.id })
        setTimeout(() => {
          requestCompanion('COMPANION_STATUS', {}).then(
            result => { check.result = result },
            () => { check.result = { error: 'companion-unavailable' } },
          )
        }, 300)
      } else {
        reply(null, { id: companionCheck.id })
      }
      return
    }
    if (method === 'READ_COMPANION_CHECK') {
      const check = companionCheck
      reply(null, check && request.params?.id === check.id
        ? check.result || { pending: true }
        : { error: 'companion-check-lost' })
      return
    }
    if (companionMethods.includes(method)) {
      if (method === 'GET_CHATS' && request.params?.language && typeof settings !== 'undefined') {
        const store = settings.settingsStorage
        const language = locale(request.params.language)
        if (store.getItem('whatszepp.watch-language') !== language) store.setItem('whatszepp.watch-language', language)
      }
      requestCompanion(method, request.params || {}).then(
        result => reply(null, result),
        () => reply(null, { error: 'companion-unavailable' }),
      )
      return
    }
    if (method === STORAGE_PROBE) {
      if (storagePending) {
        reply(null, { status: 'busy' })
        return
      }
      storagePending = true
      const store = typeof settings === 'undefined' ? undefined : settings.settingsStorage
      const api = typeof crypto === 'undefined' ? undefined : crypto
      const operation = request.params && request.params.operation
      runStorageProbe(store, api, operation).then(
        status => reply(null, { status }),
        () => reply(null, { status: 'runtime-error' }),
      ).finally(() => { storagePending = false })
      return
    }
    if (method === PROBE) {
      reply(null, { version: 1, capabilities: runtimeCapabilities() })
      return
    }
    if (method === TRANSPORT_STATUS) {
      const matches = current && request.params && request.params.id === current.id
      reply(null, { version: 1, status: matches ? current.status : 'test-lost', crypto: matches ? current.crypto : null })
      return
    }
    if (method !== TRANSPORT) {
      reply(null, { error: 'Operazione sconosciuta' })
      return
    }
    if (current && current.status === 'pending') {
      reply(null, { version: 1, id: current.id })
      return
    }
    const advanced = Boolean(request.params && request.params.advanced === true)
    const run = { id: ++runId, status: 'pending', crypto: null }
    current = run
    reply(null, { version: 1, id: run.id })
    if (advanced) {
      checkCrypto(typeof crypto === 'undefined' ? undefined : crypto).then(result => { run.crypto = result }, () => {})
    }
    Promise.resolve().then(() => {
      const Socket = typeof WebSocket === 'function' ? WebSocket : undefined
      return advanced ? checkTransport(Socket, 22000, 15000) : checkTransport(Socket)
    }).then(status => {
      run.status = status
    }, () => {
      run.status = 'runtime-error'
    })
  },
}))
