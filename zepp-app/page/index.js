import { Geolocation } from '@zos/sensor'
import { create as createMedia, codec, id as mediaId } from '@zos/media'
import { readFileSync, writeFileSync, rmSync } from '@zos/fs'
import { queryPermission, requestPermission } from '@zos/app'
import { getLanguage } from '@zos/settings'
import { defaultReplies, locale } from '../shared/preferences.js'
import { translate } from '../shared/strings.js'
import { imageChunkSize, voiceChunkBytes } from '../shared/media-transfer.js'
import { STORAGE_PROBE } from '../shared/storage-probe.js'
import * as ui from '@zos/ui'
import { onGesture, offGesture, GESTURE_RIGHT } from '@zos/interaction'
import { BasePage } from '@zeppos/zml/base-page'
import { createDemoProvider } from '../providers/demo.js'
import { PROBE, TRANSPORT, TRANSPORT_STATUS } from '../shared/probe.js'

const color = {
  background: 0x000000, panel: 0x19191c, pressed: 0x38383e,
  text: 0xf7f7f8, muted: 0xa5a5ad, accent: 0x31edaa,
  selected: 0x10392c, sent: 0x115e45, rule: 0x26262a,
}
const tabs = ['home-chat', 'home-status', 'home-call']
const filters = ['Tutte', 'Non lette', 'Gruppi', 'Preferiti']
const provider = createDemoProvider()
const localFilters = ['Tutte', 'Gruppi']
const reactions = ['👍', '❤️', '😂', '😮', '😢', '🙏']
const avatarSession = Date.now()
const base64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
function encodeAudio(bytes) {
  let encoded = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const value = (bytes[i] << 16) | ((bytes[i + 1] || 0) << 8) | (bytes[i + 2] || 0)
    encoded += base64[value >> 18] + base64[(value >> 12) & 63]
      + (i + 1 < bytes.length ? base64[(value >> 6) & 63] : '=')
      + (i + 2 < bytes.length ? base64[value & 63] : '=')
  }
  return encoded
}
function writePreview(path, encoded) {
  const bytes = []
  let value = 0, bits = 0
  for (const char of encoded) {
    if (char === '=') break
    const digit = base64.indexOf(char)
    if (digit < 0) throw new Error('Invalid preview')
    value = (value << 6) | digit
    bits += 6
    if (bits >= 8) bytes.push((value >> (bits -= 8)) & 255)
  }
  const buffer = Uint8Array.from(bytes).buffer
  writeFileSync({ path, data: buffer })
  if (readFileSync({ path })?.byteLength !== buffer.byteLength) {
    try { rmSync({ path }) } catch (_) {}
    throw new Error('Incomplete image file')
  }
}
function messageTime(timestamp, showDate = false) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return ''
  const date = new Date(timestamp < 1e12 ? timestamp * 1000 : timestamp)
  const two = value => String(value).padStart(2, '0')
  const time = two(date.getHours()) + ':' + two(date.getMinutes())
  return showDate && date.toDateString() !== new Date().toDateString()
    ? two(date.getDate()) + '/' + two(date.getMonth() + 1) + ' ' + time : time
}
let sequence = 0
const slice = (value, size) => {
  const points = Array.from(value)
  return points.length > size ? points.slice(0, size - 1).join('') + '…' : value
}

Page(BasePage({
  build() {
    ui.setStatusBarVisible(false)
    this.widgets = []
    this.trail = []
    this.route = 'home'
    this.tab = 0
    this.query = ''
    this.filter = 0
    this.offset = 0
    this.language = typeof getLanguage === 'function' ? locale(getLanguage()) : 'it'
    this.quickReplies = defaultReplies[this.language]
    this.demo ??= false
    this.localChats = []
    this.localMessages = []
    this.chatPhotos = new Map()
    this.chatListStatus = 'Caricamento chat…'

    this.updateTab = 'Stati'
    onGesture(event => {
      if (event !== GESTURE_RIGHT || this.keyboardOpen || !this.trail.length) return false
      this.back()
      return true
    })
    this.render()
    if (!this.demo) this.loadChats()
  },
  onDestroy() {
    this.stopAudio()
    this.destroyed = true
    offGesture()
    this.stopGps()
    this.stopLive()
    this.stopVoice()
    this.clearGallery()
    this.clearAvatars()
    this.clearChatPhotos()
    this.clearImageViewer()
    clearTimeout(this.receiptTimer)
    clearTimeout(this.probeTimer)
    if (this.keyboardOpen) ui.deleteKeyboard()
  },
  box(x, y, w, h, fill, radius = 0) {
    this.widgets.push(ui.createWidget(ui.widget.FILL_RECT, { x, y, w, h, color: fill, radius }))
  },
  text(text, x, y, w, h, size = 20, fill = color.text, options = {}) {
    this.widgets.push(ui.createWidget(ui.widget.TEXT, {
      x, y, w, h, text: options.content ? text : translate(this.language, text),
      text_size: size, color: fill, align_v: ui.align.CENTER_V, ...options,
    }))
  },
  button(text, x, y, w, h, action, active = false, size = 19) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x, y, w, h, radius: Math.floor(h / 2), text: translate(this.language, text), text_size: size,
      color: active ? color.accent : color.text,
      normal_color: active ? color.selected : color.panel, press_color: color.pressed, click_func: action,
    }))
  },
  symbol(name, x, y, size) {
    this.widgets.push(ui.createWidget(ui.widget.IMG, { x, y, w: size, h: size, src: 'symbol-' + name + '.png' }))
  },
  iconButton(name, x, y, w, h, action, active = false) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x, y, w, h, normal_src: 'ctl-' + name + (active ? '-active.png' : '-normal.png'),
      press_src: 'ctl-' + name + '-pressed.png', click_func: action,
    }))
  },
  rowHitTarget(y, height, action) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x: 24, y, w: 342, h: height,
      normal_src: 'row-' + height + '-clear.png',
      press_src: 'row-' + height + '-pressed.png',
      click_func: action,
    }))
  },
  row(title, detail, y, action, trailing = true) {
    this.text(slice(title, 27), 34, y + (detail ? 3 : 13), trailing ? 256 : 320, 34, 23)
    if (detail) this.text(slice(detail, 32), 34, y + 34, 280, 24, 17, color.muted)
    if (trailing) this.symbol('next', 327, y + 22, 20)
    this.box(34, y + 63, 322, 1, color.rule)
    if (action) this.rowHitTarget(y, 64, action)
  },
  open(route, item) {
    if (this.route === 'chat' && route !== 'chat') this.stopAudio()
    this.trail.push({ route: this.route, item: this.item })
    this.route = route
    if (route === 'emoji') this.emojiGroup = 0
    this.item = item
    this.render()
    if (route === 'quick' && !this.demo) this.refreshQuickReplies()
  },
  back() {
    if (this.route === 'chat') this.stopAudio()
    if (this.route === 'image-viewer') this.clearImageViewer()
    if (this.route === 'chat') this.clearChatPhotos()
    if (this.route === 'chat') clearTimeout(this.receiptTimer)
    if (this.route === 'voice') { this.stopVoice(); this.voiceSeconds = 0 }
    if (this.route === 'gallery' && !this.demo) this.clearGallery()
    if (this.route === 'photo') this.photoExpanded = false
    if (this.route === 'location') {
      this.stopGps()
      this.coordinates = undefined
      this.gpsText = ''
    }
    const previous = this.trail.pop()
    if (previous) {
      this.route = previous.route
      this.item = previous.item
      this.render()
    }
  },
  keyboard(initial, commit, mode = 'CHAR') {
    if (this.keyboardOpen) return
    if (typeof ui.createKeyboard !== 'function' || !ui.inputType) {
      this.notice = 'Tastiera di sistema non disponibile'
      this.render()
      return
    }
    const close = () => {
      this.keyboardOpen = false
      ui.deleteKeyboard()
    }
    try {
      this.keyboardOpen = true
      ui.createKeyboard({
        inputType: ui.inputType[mode], text: initial,
        onComplete: (_, result) => {
          close()
          if (result && typeof result.data === 'string') commit(result.data)
        },
        onCancel: close,
      })
    } catch (_) {
      this.keyboardOpen = false
      this.notice = 'Impossibile aprire la tastiera'
      this.render()
    }
  },
  header(title, home = false) {
    if (home) {
      this.text('Demo', 36, 19, 170, 23, 15, color.muted)
      this.text(title, 34, 42, 265, 53, 34)
      this.iconButton('home-settings', 306, 43, 52, 50, () => this.open('settings'))
    } else {
      this.iconButton('header-back', 30, 34, 50, 50, () => this.back())
      this.clock()
      this.text(slice(title, 22), 92, 44, 250, 47, 26)
    }
    this.box(32, 96, 326, 1, color.rule)
  },
  render() {
    for (const widget of this.widgets) ui.deleteWidget(widget)
    this.widgets.length = 0
    this.box(0, 0, 390, 450, color.background)
    if (this.route === 'home') {
      this.symbol('logo', 31, 50, 42)
      this.text('WhatsZepp', 82, 47, 198, 50, 29)
      this.iconButton('home-search', 301, 47, 55, 52, () => this.search(), true)
      this.text(this.demo ? 'DEMO' : 'COMPANION', 35, 18, 130, 25, 14, color.muted)
      this.clock()
      this.box(28, 108, 334, 57, color.panel, 27)
      tabs.forEach((name, i) => this.iconButton(name, 30 + i * 110, 110, 108, 53, () => {
        this.tab = i
        this.render()
      }, i === this.tab))
      if (this.tab === 0) this.chats()
      if (this.tab === 1 && this.demo) this.updates()
      if (this.tab === 2 && this.demo) provider.calls.forEach((call, i) => this.row(call.title, call.detail, 179 + i * 69, null, ''))
      if (this.tab !== 0 && !this.demo) this.text('Disponibile in modalità demo', 34, 214, 322, 60, 20, color.muted)
      this.iconButton('home-settings', 309, 380, 52, 50, () => this.open('settings'))
    }
    if (this.route === 'chat') this.conversation()
    if (this.route === 'reaction') this.renderReactions()
    if (this.route === 'long-message') this.renderLongMessage()
    if (this.route === 'attach') this.attach()
    if (this.route === 'emoji') this.emoji()
    if (this.route === 'voice') this.voice()
    if (this.route === 'photo') this.photo()
    if (this.route === 'image-viewer') this.renderImageViewer()
    if (this.route === 'gallery') this.gallery()
    if (this.route === 'stickers') this.stickers()
    if (this.route === 'location') this.location()
    if (this.route === 'live') this.live()
    if (this.route === 'settings') this.settings()
    if (this.route === 'welcome') {
      this.header('Associazione')
      this.text('Modalità dimostrativa', 34, 123, 322, 48, 29)
      this.text('Puoi esplorare la demo senza account.', 34, 178, 322, 66, 21, color.muted, { text_style: ui.text_style.WRAP })
      this.button('Apri la demo', 42, 314, 306, 52, () => { this.trail = []; this.route = 'home'; this.render() }, true)
    }
    if (this.route === 'detail') {
      this.header(this.item.title)
      this.text(this.item.time + (this.item.reaction ? '  ·  ' + this.item.reaction : ''), 34, 111, 322, 36, 17, color.muted)
      this.box(25, 155, 340, 154, color.panel, 24)
      this.text(this.item.body, 43, 170, 304, 122, 25, color.text, { text_style: ui.text_style.WRAP })
    }
    if (this.route === 'community') {
      this.header('Vita di quartiere')
      this.text(provider.community.description, 30, 120, 330, 36, 18, color.muted)
      provider.community.groups.forEach((id, i) => {
        const chat = provider.list({ limit: 20 }).find(entry => entry.id === id)
        this.row(i === 0 ? 'Annunci' : chat.title, chat.preview, 160 + i * 66, () => this.openChat(chat))
      })
    }
    if (this.route === 'quick') {
      this.header('Risposte rapide')
      this.quickReplies.forEach((phrase, i) => this.row(phrase, '', 111 + i * 66, () => {
        this.draft = phrase
        this.back()
        if (this.route === 'attach') this.back()
      }))
    }
    if (this.route === 'probe') {
      this.header('Diagnostica')
      const lines = this.probeText.split('\n')
      if (lines.length === 1) {
        this.text(lines[0], 34, 127, 322, 148, 22, color.muted, { text_style: ui.text_style.WRAP })
      } else {
        lines.forEach((line, i) => {
          const [label, status] = line.split('  ')
          const y = 106 + i * 31
          this.text(label, 36, y, 235, 30, 20)
          this.text(status, 279, y, 73, 30, 19, status === 'sì' ? color.accent : color.muted, { align_h: ui.align.CENTER_H })
          this.box(36, y + 30, 316, 1, color.rule)
        })
      }
      this.button(this.demo ? 'Verifica telefono' : 'Test companion', 32, 365, 157, 54,
        () => this.demo ? this.probe() : this.probeCompanion(), true, 16)
      this.button('Test WebSocket', 201, 365, 157, 54, () => this.open('transport'), false, 16)
    }
    if (this.route === 'transport') {
      this.header('Test WebSocket')
      this.text(this.transportText || 'Verifica il collegamento con i server di prova. Per il test avanzato blocca il telefono appena compare l’avviso.', 35, 113, 320, 181, 20,
        color.text, { text_style: ui.text_style.WRAP })
      if (!this.transportPending) {
        this.button('Test rapido', 36, 308, 318, 54, () => this.testTransport())
        this.button('Test avanzato', 36, 370, 318, 54, () => this.testTransport(true), true)
      }
    }
    if (this.route === 'storage') {
      this.header('Test archivio')
      this.text(this.storageText || 'Salva e verifica un record fittizio cifrato sul telefono.', 34, 107, 322, 113, 22,
        color.text, { text_style: ui.text_style.WRAP })
      if (!this.storagePending) {
        this.button('Salva prova', 35, 233, 320, 54, () => this.testStorage('write'), true)
        this.button('Leggi e verifica', 35, 299, 320, 54, () => this.testStorage('read'))
        this.button('Cancella prova', 35, 365, 320, 54, () => this.testStorage('clear'))
      }
    }
    if (this.notice) {
      this.box(28, 304, 334, 65, color.panel, 14)
      this.text(this.notice, 39, 304, 312, 65, 19, color.text, { text_style: ui.text_style.WRAP })
      this.notice = ''
    }
  },
  search() {
    this.keyboard(this.query, value => {
      this.query = value
      this.tab = 0
      this.offset = 0
      this.render()
    })
  },
  avatar(label, x, y, fill, chat) {
    this.box(x, y, 48, 48, fill, 24)
    if (label) this.text(label, x, y, 48, 48, 19, color.text, { align_h: ui.align.CENTER_H })
    else this.symbol('group', x + 9, y + 9, 30)
    if (chat?.avatarPath) this.widgets.push(ui.createWidget(ui.widget.IMG,
      { x: x + 4, y: y + 4, w: 40, h: 40, src: 'data://' + chat.avatarPath }))
  },
  clearAvatars() {
    for (const chat of this.localChats || []) {
      if (chat.avatarPath) try { rmSync({ path: chat.avatarPath }) } catch (_) {}
    }
  },
  async loadAvatarRows(chats) {
    if (this.avatarLoading || this.loadingChats) return
    this.avatarLoading = true
    const offset = this.offset
    try {
      for (const chat of chats) {
        if (this.destroyed || this.demo || this.route !== 'home' || this.loadingChats || offset !== this.offset) break
        if (!chat.hasAvatar || chat.avatarPath || chat.avatarMissing) continue
        const reply = await this.localRequest('GET_AVATAR', { chatId: chat.id })
        if (this.destroyed || !this.localChats.includes(chat)) break
        if (reply.chatId !== chat.id) { chat.avatarMissing = true; continue }
        if (reply.name) chat.title = reply.name
        if (!reply.preview) { chat.avatarMissing = true; continue }
        const path = 'whatszepp-avatar-' + avatarSession + '-' + (++sequence) + '.png'
        try {
          writePreview(path, reply.preview)
          chat.avatarPath = path
        } catch (_) { chat.avatarMissing = true }
      }
    } finally {
      this.avatarLoading = false
    }
    if (!this.destroyed && (this.route === 'home' || this.route === 'chat')) this.render()
  },
  clock() {
    const now = new Date()
    const two = value => ('0' + value).slice(-2)
    this.text(two(now.getHours()) + ':' + two(now.getMinutes()), 284, 17, 69, 28, 17, color.text,
      { align_h: ui.align.CENTER_H })
  },
  chats() {
    const matches = this.localChats.filter(chat => (!this.filter || chat.group)
      && chat.title.toLowerCase().includes(this.query.trim().toLowerCase()))
    const results = this.demo
      ? provider.list({ query: this.query, filter: filters[this.filter], offset: this.offset, limit: 4 })
      : matches.slice(this.offset, this.offset + 4)
    results.slice(0, 3).forEach((item, index) => {
      const y = 172 + index * 64
      this.avatar(item.group ? '' : item.title[0], 33, y + 7, item.color, item)
      this.text(slice(item.title, 17), 94, y + 3, 168, 30, 22, color.text, { content: true })
      this.text(slice(item.preview, 23), 94, y + 32, 206, 26, 17, color.muted, { content: true })
      this.text(item.time, 263, y + 3, 90, 25, 14, color.muted, { align_h: ui.align.CENTER_H })
      if (item.unread) {
        this.box(313, y + 29, 26, 26, color.accent, 13)
        this.text(item.unread > 99 ? '99+' : String(item.unread), 313, y + 29, 26, 26, 13, color.background, { align_h: ui.align.CENTER_H })
      }
      this.box(94, y + 62, 257, 1, color.rule)
      this.rowHitTarget(y, 64, () => this.openChat(item))
    })
    if (!results.length || (!this.demo && this.chatListStatus)) {
      this.text((!this.demo && this.chatListStatus) || 'Nessuna conversazione trovata', 34, results.length ? 360 : 207,
        322, results.length ? 20 : 100, results.length ? 14 : 20, color.muted, { text_style: ui.text_style.WRAP })
    }
    if (!this.demo && !this.avatarLoading && !this.loadingChats && results.slice(0, 3).some(chat =>
      chat.hasAvatar && !chat.avatarPath && !chat.avatarMissing)) this.loadAvatarRows(results.slice(0, 3))
    if (!this.demo) {
      if (this.offset > 0) this.button('‹', 94, 376, 58, 57, () => { this.offset -= 3; this.render() }, true, 28)
      this.button('Aggiorna', 155, 376, 84, 57, () => this.loadChats(), false, 14)
      if (results.length > 3) this.button('›', 243, 376, 58, 57, () => { this.offset += 3; this.render() }, true, 28)
    } else if (results.length > 3 || this.offset) this.button(results.length > 3 ? 'Altre chat'
      : this.offset ? 'Prime chat' : 'Aggiorna', 109, 380, 168, 50, () => {
      if (results.length > 3) this.offset += 3
      else if (this.offset) this.offset = 0
      else this.loadChats()
      this.render()
    }, false, 16)
    this.iconButton(this.query ? 'home-clear' : 'home-filter', 29, 380, 54, 50, () => {
      if (this.query) this.query = ''
      else this.filter = (this.filter + 1) % (this.demo ? filters.length : localFilters.length)
      this.offset = 0
      this.render()
    }, Boolean(this.query || this.filter))
  },
  openChat(chat) {
    this.conversationInstance = {}
    this.draft = ''
    this.historyOffset = 0
    this.readIds = new Set()
    this.localMessages = []
    this.messageStatus = ''
    this.open('chat', chat)
    if (!this.demo) this.loadMessages(chat.id)
  },
  async localRequest(method, params) {
    let timer
    try {
      const requestTimeout = ['GET_IMAGE', 'GET_AUDIO'].includes(method) ? 17500 : ['SEND_MSG', 'REACT'].includes(method) ? 15000 : 5500
      const deadline = new Promise((_, reject) => {
        // ZML can spend up to five seconds on its handshake before its request timer starts.
        timer = setTimeout(() => reject(new Error('Timeout')), requestTimeout + 6000)
      })
      const reply = await Promise.race([this.request({ method, params }, { timeout: requestTimeout }), deadline])
      return reply || { error: 'side-no-response' }
    } catch (error) {
      const transportErrors = {
        1: 'side-handshake-timeout',
        2: 'side-ble-disconnected',
        3: 'side-not-running',
        4: 'side-request-timeout',
      }
      return { error: transportErrors[error?.code] || 'side-no-response' }
    } finally {
      clearTimeout(timer)
    }
  },
  companionError(error) {
    if (error === 'companion-token-required' || error === 'authentication-required') {
      return 'Configura il token nelle impostazioni di WhatsZepp sul telefono'
    }
    if (error === 'disconnected') return 'Apri il companion e riprendi la sessione'
    if (error === 'side-no-response') return 'Z01 · Il Side Service non risponde'
    if (error === 'side-handshake-timeout') return 'Z11 · Zepp non conferma l’avvio del Side Service'
    if (error === 'side-ble-disconnected') return 'Z12 · Il Bip 6 risulta scollegato da Zepp'
    if (error === 'side-not-running') return 'Z13 · Zepp non ha avviato il Side Service'
    if (error === 'side-request-timeout') return 'Z14 · Zepp si è collegato, ma la richiesta è scaduta'
    if (error === 'side-version-mismatch') return 'Z15 · Il Side Service risponde con una versione precedente'
    if (error === 'side-check-start-timeout') return 'Z16 · Zepp risponde al ping. Nessuna conferma di avvio del test HTTP.'
    if (error === 'side-check-read-timeout') return 'Z17 · Zepp ha avviato il test HTTP. La lettura del risultato scade.'
    if (error === 'companion-fetch-timeout') return 'Z02 · Nessuna risposta dal server locale'
    if (error === 'companion-http-blocked') return 'Z03 · Zepp blocca la richiesta HTTP locale'
    if (error === 'companion-port-closed') return 'Z04 · Porta 8080 chiusa sul telefono'
    if (error === 'companion-fetch-failed') return 'Z05 · Zepp non riesce a fare la richiesta locale'
    if (error === 'not-local') return 'Z06 · Il companion ha rifiutato la richiesta Zepp'
    if (error === 'companion-check-lost') return 'Z10 · Zepp ha perso il test. Tocca di nuovo Test companion.'
    if (error?.startsWith('companion-http-')) return 'Z07 · Risposta HTTP ' + error.slice(-3)
    return 'Z08 · Risposta del companion inattesa'
  },
  async probeCompanion() {
    if (this.probingCompanion || this.loadingChats) return
    this.probingCompanion = true
    this.probeText = 'Controllo del collegamento locale…'
    this.render()
    let handshake = await this.localRequest('PING_COMPANION_SIDE', {})
    if (handshake.error === 'side-handshake-timeout' && !this.destroyed) {
      handshake = await this.localRequest('PING_COMPANION_SIDE', {})
    }
    if (this.destroyed) return
    const start = handshake.sideVersion === 34
      ? await this.localRequest('START_COMPANION_CHECK', {})
      : { error: handshake.error || 'side-version-mismatch' }
    let result = start
    if (Number.isInteger(start.id)) {
      this.probeText = 'Zepp risponde. Controllo il companion Android…'
      if (!this.destroyed && this.route === 'probe') this.render()
      for (let attempt = 0; attempt < 6 && !this.destroyed; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 850))
        if (this.destroyed) break
        result = await this.localRequest('READ_COMPANION_CHECK', { id: start.id })
        if (!result.pending) break
      }
      if (result.pending) result = { error: 'companion-fetch-timeout' }
      if (result.error === 'side-request-timeout') result = { error: 'side-check-read-timeout' }
      if (result.error === 'side-no-response') result = { error: 'companion-check-lost' }
    } else if (handshake.sideVersion === 34 && start.error === 'side-request-timeout') {
      result = { error: 'side-check-start-timeout' }
    } else if (start.error === 'Operazione sconosciuta') {
      result = { error: 'side-version-mismatch' }
    }
    this.probingCompanion = false
    this.probeText = typeof result.connected === 'boolean'
      ? (result.connected ? 'Z00 · Zepp vede il companion. WhatsApp è connesso.'
        : 'Z09 · Zepp vede il companion. WhatsApp è scollegato.')
      : this.companionError(result.error)
    if (!this.destroyed && this.route === 'probe') this.render()
  },
  async loadChats() {
    if (this.loadingChats || this.destroyed) return
    this.loadingChats = true
    this.chatListStatus = 'Caricamento chat…'
    if (this.route === 'home') this.render()
    let reply
    const items = []
    do {
      reply = await this.localRequest('GET_CHATS', { limit: 10, offset: items.length, language: this.language })
      if (!Array.isArray(reply.items)) break
      items.push(...reply.items)
    } while (reply.more && reply.items.length && items.length < 50 && !this.destroyed)
    this.loadingChats = false
    if (Array.isArray(reply.items)) {
      this.clearAvatars()
      const stamp = chat => chat.timestamp >= 1e12 ? chat.timestamp / 1000 : Number(chat.timestamp) || 0
      this.localChats = [...new Map(items.map(chat => [chat.id, chat])).values()]
        .sort((a, b) => stamp(b) - stamp(a) || a.id.localeCompare(b.id)).map(chat => ({
        id: chat.id, title: chat.name || chat.id, preview: chat.lastMessage || '',
        time: messageTime(chat.timestamp, true), group: chat.id.endsWith('@g.us'), color: 0x3c6d66,
        hasAvatar: chat.hasAvatar, unread: chat.unread,
      }))
      this.offset = 0
      this.chatListStatus = ''
    } else {
      this.chatListStatus = this.companionError(reply.error)
    }
    if (!this.destroyed && !this.demo && this.route === 'home') this.render()
  },
  async loadMessages(chatId, silent = false) {
    clearTimeout(this.receiptTimer)
    const attempt = {}
    this.messageAttempt = attempt
    if (!silent) {
      this.messageStatus = 'Caricamento…'
      if (this.route === 'chat') this.render()
    }
    const reply = await this.localRequest('GET_MESSAGES', { chatId, limit: 12 })
    if (this.destroyed || this.demo || this.messageAttempt !== attempt) return
    if (Array.isArray(reply.items)) {
      const previous = JSON.stringify(this.localMessages)
      this.localMessages = reply.items.map(message => ({
        body: message.text, time: messageTime(message.timestamp), outgoing: message.fromMe, status: message.status,
        id: message.id, image: message.image, audio: message.audio, sender: message.sender,
      }))
      if (!silent) this.historyOffset = 0
      this.messageStatus = reply.items.length ? '' : 'Nessun messaggio'
      if (silent && previous === JSON.stringify(this.localMessages)) this.skipReceiptRender = true
    } else if (!silent) {
      this.messageStatus = 'Caricamento non riuscito'
      this.notice = this.companionError(reply.error)
    }
    if (this.route === 'chat' && this.item?.id === chatId) {
      if (!this.keyboardOpen && !this.skipReceiptRender) this.render()
      this.skipReceiptRender = false
      if (this.localMessages.some(message => message.outgoing && (message.status || 0) < 4)) {
        this.receiptTimer = setTimeout(() => {
          if (!this.destroyed && this.route === 'chat' && this.item?.id === chatId) this.loadMessages(chatId, true)
        }, 12000)
      }
    }
  },
  async refreshQuickReplies() {
    const reply = await this.localRequest('GET_PREFERENCES', {})
    if (!Array.isArray(reply.replies) || this.destroyed) return
    this.quickReplies = defaultReplies[this.language].map((fallback, index) => reply.replies[index] || fallback)
    if (this.route === 'quick') this.render()
  },
  markVisibleRead(messages) {
    if (this.keyboardOpen) return
    const pending = this.readIds
    const ids = messages.filter(message => !message.outgoing && message.id && !pending.has(message.id))
      .map(message => message.id)
    if (!ids.length) return
    const chatId = this.item.id
    ids.forEach(id => pending.add(id))
    this.localRequest('MARK_READ', { chatId, ids }).then(reply => {
      if (!reply.success) ids.forEach(id => pending.delete(id))
      else {
        const chat = this.localChats.find(entry => entry.id === chatId)
        if (chat?.unread) chat.unread = Math.max(0, chat.unread - ids.length)
      }
    })
  },
  async sendLocalText(chatId) {
    if (this.sendingText) return
    this.sendingText = true
    const text = this.draft
    const conversation = this.conversationInstance
    this.messageStatus = 'Invio in corso…'
    this.render()
    const reply = await this.localRequest('SEND_MSG', { chatId, text })
    this.sendingText = false
    if (this.destroyed || this.demo || this.conversationInstance !== conversation) return
    if (reply.success) {
      if (this.draft === text) this.draft = ''
      await this.loadMessages(chatId)
      this.loadChats()
    } else {
      this.messageStatus = 'Invio non confermato'
      this.notice = reply.error === 'disconnected' || reply.error === 'companion-token-required'
        ? this.companionError(reply.error) : 'Verifica in WhatsApp prima di riprovare.'
      if (this.route === 'chat') this.render()
    }
  },
  conversation() {
    this.clock()
    this.button('‹', 23, 35, 67, 66, () => this.back(), false, 34)
    this.avatar(this.item.title[0], 98, 46, this.item.color, this.item)
    this.text(slice(this.item.title, 20), 153, 43, 210, 31, 24, color.text, { content: true })
    this.text(this.demo ? 'Conversazione demo' : (this.messageStatus || 'Aggiorna messaggi'), 144, 74, 217, 24, 15, color.muted)
    this.box(25, 109, 340, 255, 0x071410, 20)
    const all = this.demo ? provider.read(this.item.id) : this.localMessages
    const end = all.length - this.historyOffset
    const heightOf = message => message.image || message.body.length <= 67 ? 92 : 178
    const last = all[end - 1]
    const count = last && end > 1 && heightOf(last) + heightOf(all[end - 2]) <= 204 ? 2 : 1
    if (end > count || this.historyOffset) this.button(end > count ? 'Precedenti' : 'Recenti', 111, 110, 168, 35, () => {
      this.historyOffset = end > count ? this.historyOffset + count : 0
      this.render()
    }, false, 15)
    const visible = end > 0 ? all.slice(Math.max(0, end - count), end) : []
    let y = 151
    visible.forEach(message => {
      const height = heightOf(message)
      const x = this.demo && !message.outgoing ? 33 : message.outgoing ? 77 : 67
      const width = 278
      const sender = this.item.group && (message.outgoing ? (message.sender || 'Tu') : message.sender)
      const top = sender ? 23 : 6
      this.box(x, y, width, height, message.outgoing ? color.sent : color.panel, 17)
      if (sender) this.text(slice(sender, 26), x + (message.image ? 90 : 13), y + 3,
        width - (message.image ? 103 : 26), 19, 14, color.accent, { content: true })
      if (message.audio && message.id) {
        const playback = this.audioPlayback?.messageId === message.id ? this.audioPlayback : undefined
        this.iconButton(playback?.playing ? 'audio-stop' : 'audio-play', x + 10, y + top, 46, 40,
          () => this.playAudio(message.id), Boolean(playback?.playing))
        this.text(playback?.label || 'Messaggio vocale', x + 65, y + top, 191, 40, 16)
      } else if (message.image && message.id) {
        const preview = this.chatPhotos.get(message.id)
        if (preview?.path) this.drawLocalImage(preview, x + 14, y + 5)
        this.text('Apri foto', x + (preview?.path ? 90 : 13), y + top, 180, 53 - top + 6, 20)
        this.messageTap(x, y, width, height, () => this.openImageViewer({ chatId: this.item.id, messageId: message.id }))
      } else {
        this.text(slice(message.body, height > 92 ? 145 : 67), x + 13, y + top, width - 26, height - 27 - top, 22, color.text,
          { text_style: ui.text_style.WRAP, content: true })
        if (height > 92) this.messageTap(x, y, width, height, () => {
          this.longMessage = message.body
          this.longOffset = 0
          this.open('long-message', this.item)
        })
      }
      if (!this.demo && message.id) this.iconButton('reaction', 20, y + 16, 46, 48, () => {
        this.reactionMessage = message
        this.reactionStatus = ''
        this.open('reaction', this.item)
      })
      this.text(message.time, x + 180, y + height - 25, 58, 19, 13, color.muted)
      if (message.outgoing && this.demo) this.symbol('receipts', x + 240, y + height - 24, 18)
      if (message.outgoing && !this.demo && message.status >= 2) {
        this.symbol(message.status === 2 ? 'check-sent' : message.status === 3 ? 'check-delivered'
          : 'check-read', x + 239, y + height - 27, 26)
      }
      y += height + 10
    })
    if (!this.demo && this.readIds) this.markVisibleRead(visible)
    if (!this.demo && !this.imageLoading && !this.keyboardOpen) {
      const photo = all.slice(Math.max(0, end - 2), end)
        .find(message => message.image && message.id && !this.chatPhotos.has(message.id))
      if (photo) this.loadChatPhoto(photo.id)
    }
    this.iconButton('chat-add', 28, 377, 55, 53, () => this.open('attach', this.item), true)
    this.button(this.draft ? slice(this.draft, 15) : 'Messaggio…', 90, 377, 209, 53, () => this.keyboard(this.draft, value => {
      this.draft = value.slice(0, 500)
      this.render()
    }), false, 19)
    this.iconButton(this.draft.trim() ? 'chat-send' : 'chat-mic', 307, 377, 55, 53, () => {
      if (!this.draft.trim()) {
        this.open('voice', this.item)
      } else if (!this.demo) {
        this.sendLocalText(this.item.id)
      } else if (provider.send(this.item.id, this.draft, String(++sequence))) {
        this.draft = ''
        this.historyOffset = 0
        this.render()
      }
    }, true)
  },
  messageTap(x, y, w, h, click_func) {
    this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
      x, y, w, h, text: '', normal_color: 0x00000000, press_color: color.pressed, click_func,
    }))
  },
  renderLongMessage() {
    this.header('Messaggio')
    const characters = Array.from(this.longMessage || '')
    const offset = this.longOffset || 0
    this.text(characters.slice(offset, offset + 210).join(''), 34, 111, 322, 267, 22, color.text,
      { text_style: ui.text_style.WRAP, content: true })
    if (offset > 0) this.button('‹', 48, 381, 70, 50, () => { this.longOffset = offset - 210; this.render() })
    if (offset + 210 < characters.length) this.button('›', 272, 381, 70, 50, () => { this.longOffset = offset + 210; this.render() })
  },
  renderReactions() {
    this.header('Reagisci')
    reactions.forEach((emoji, index) => this.button(emoji, 40 + (index % 3) * 107, 125 + Math.floor(index / 3) * 84,
      95, 71, () => this.sendReaction(emoji), false, 33))
    if (this.reactionStatus) this.text(this.reactionStatus, 35, 310, 320, 80, 19, color.muted,
      { text_style: ui.text_style.WRAP })
  },
  async sendReaction(emoji) {
    if (this.reacting) return
    const chat = this.item
    const message = this.reactionMessage
    this.reacting = true
    this.reactionStatus = 'Invio in corso…'
    this.render()
    const reply = await this.localRequest('REACT', { chatId: chat.id, messageId: message.id, text: emoji })
    this.reacting = false
    if (this.destroyed || this.route !== 'reaction' || this.reactionMessage !== message) return
    if (reply.success) this.back()
    else { this.reactionStatus = 'Invio non confermato'; this.render() }
  },
  attach() {
    this.header('Allega')
    const actions = [
      ['sticker', 'Stickers', () => this.demo ? this.open('stickers', this.item) : this.openLocalGallery('sticker')],
      ['gallery', 'Galleria', () => this.demo ? this.open('gallery', this.item) : this.openLocalGallery('image')],
      ['mic', this.demo ? 'Vocale demo' : 'Messaggio vocale', () => this.open('voice', this.item)],
      ['pin', 'Posizione', () => this.open('location', this.item)],
    ]
    actions.forEach(([icon, label, action], index) => {
      const x = 28 + (index % 2) * 171
      const y = 116 + Math.floor(index / 2) * 134
      this.box(x, y, 163, 122, color.panel, 25)
      this.symbol(icon, x + 59, y + 16, 44)
      this.text(label, x + 8, y + 69, 147, 42, 17, color.text, { align_h: ui.align.CENTER_H })
      this.widgets.push(ui.createWidget(ui.widget.BUTTON, {
        x, y, w: 163, h: 122, normal_src: 'tile-clear.png', press_src: 'tile-pressed.png', click_func: action,
      }))
    })
    this.iconButton('attach-emoji', 28, 382, 163, 48, () => this.open('emoji'))
    this.iconButton('attach-quick', 199, 382, 163, 48, () => this.open('quick'))
  },
  stickers() {
    this.header('Stickers')
    this.text('La raccolta di WhatsApp non è ancora collegata.', 35, 108, 320, 75, 18, color.muted,
      { text_style: ui.text_style.WRAP })
    const examples = [['smile', 'Sorriso'], ['symbols', 'Scintilla'], ['chat', 'Saluto']]
    examples.forEach(([icon, label], index) => {
      const x = 28 + index * 112
      this.iconButton('sticker-' + icon, x, 203, 108, 84, () => {
        this.draft = 'Sticker demo: ' + label
        this.back()
        this.back()
      })
    })
    this.text('Sticker di esempio', 35, 309, 320, 42, 17, color.muted)
  },
  gallery() {
    if (!this.demo) {
      this.renderGallery()
      return
    }
    this.header('Galleria')
    this.text('Le foto del telefono richiedono un selettore Android.', 35, 114, 320, 105, 22, color.muted,
      { text_style: ui.text_style.WRAP })
    this.button('Apri foto demo', 36, 321, 318, 54, () => this.open('photo', this.item), true)
  },
  openLocalGallery(kind) {
    this.galleryKind = kind
    this.galleryOffset = 0
    this.galleryText = ''
    this.open('gallery', this.item)
    this.loadGallery(0)
  },
  clearGallery() {
    this.galleryAttempt = undefined
    this.selectedPhoto = undefined
    for (const photo of this.photos || []) {
      if (photo.path) try { rmSync({ path: photo.path }) } catch (_) {}
    }
    this.photos = []
  },
  async loadGallery(offset) {
    this.clearGallery()
    const attempt = {}
    this.galleryAttempt = attempt
    this.galleryText = 'Caricamento foto…'
    this.render()
    const reply = await this.localRequest('GET_GALLERY', { offset })
    if (this.destroyed || this.galleryAttempt !== attempt) return
    if (Array.isArray(reply.items)) {
      this.galleryOffset = offset
      this.photos = reply.items.map(photo => ({ id: photo.id }))
      this.galleryText = this.photos.length ? '' : 'Nessuna foto disponibile'
    } else {
      this.galleryText = reply.error === 'gallery-permission'
        ? 'Sul telefono apri il companion e tocca Accesso galleria.'
        : reply.error === 'gallery-response' || reply.error === 'not-found'
          ? 'Controlla che il companion Android sia aggiornato alla 0.6.0.'
        : this.companionError(reply.error)
    }
    this.render()
    for (const photo of this.photos) {
      if (this.galleryAttempt !== attempt || this.destroyed) break
      const preview = await this.fetchWatchImage({ photo: photo.id, small: true },
        () => this.galleryAttempt === attempt && !this.destroyed)
      if (this.galleryAttempt !== attempt || this.destroyed) break
      if (!preview?.path) continue
      Object.assign(photo, preview)
      this.render()
    }
  },
  renderGallery() {
    this.header(this.galleryKind === 'sticker' ? 'Sticker da foto' : 'Galleria')
    if (this.galleryText) this.text(this.galleryText, 33, 99, 324, 76, 17, color.muted,
      { text_style: ui.text_style.WRAP })
    const photos = this.photos || []
    photos.forEach((photo, index) => {
      const y = 108 + index * 65
      this.box(32, y, 326, 64, this.selectedPhoto === photo ? color.selected : color.panel, 12)
      if (photo.path) this.drawLocalImage(photo, 38 + Math.floor((64 - photo.width) / 2), y + Math.floor((64 - photo.height) / 2))
      this.text('Foto ' + (this.galleryOffset + index + 1), 111, y, 228, 64, 18)
      this.rowHitTarget(y, 64, () => {
        if (!this.sendingMedia) {
          this.selectedPhoto = photo
          this.openImageViewer({ photo: photo.id })
        }
      })
    })
    if (this.selectedPhoto) this.button(this.galleryKind === 'sticker' ? 'Invia sticker' : 'Invia foto',
      115, 377, 160, 50, () => this.sendGalleryPhoto(), true, 16)
    if (this.galleryOffset) this.button('‹', 32, 377, 65, 50, () => this.loadGallery(this.galleryOffset - 4))
    if (photos.length === 4) this.button('›', 292, 377, 65, 50, () => this.loadGallery(this.galleryOffset + 4))
    if (!photos.length && this.galleryOffset === 0) this.button('Riprova', 115, 377, 160, 50, () => this.loadGallery(0))
  },
  async sendGalleryPhoto() {
    if (this.sendingMedia || !this.selectedPhoto) return
    const attempt = this.galleryAttempt
    this.sendingMedia = true
    this.galleryText = 'Invio in corso…'
    this.render()
    const result = await this.mediaSend('SEND_MEDIA',
      { chatId: this.item.id, kind: this.galleryKind, photo: this.selectedPhoto.id })
    this.sendingMedia = false
    if (this.destroyed || this.galleryAttempt !== attempt) return
    this.selectedPhoto = undefined
    this.galleryText = result.success ? 'Inviato' : 'Invio non confermato. Controlla in WhatsApp.'
    this.render()
  },
  async fetchWatchImage(params, active, audio = false) {
    const info = await this.localRequest(audio ? 'GET_AUDIO' : 'GET_IMAGE', params)
    if (!active()) return null
    if (!info.id) return { error: info.error || 'image-unavailable' }
    if (!Number.isInteger(info.size) || info.size < 1 || info.size > 550000 ||
      (!audio && ![info.width, info.height].every(size => Number.isInteger(size) && size >= 1 && size <= 312))) {
      return { error: 'image-unavailable' }
    }
    const chunks = []
    for (let offset = 0; offset < info.size; offset += imageChunkSize) {
      const part = await this.mediaChunk('IMAGE_CHUNK', { id: info.id, offset }, active)
      if (!active()) return null
      if (typeof part.data !== 'string' || part.data.length !== Math.min(imageChunkSize, info.size - offset)) {
        return { error: part.error || 'image-transfer-lost' }
      }
      chunks.push(part.data)
    }
    const path = 'whatszepp-media-' + (++sequence) + (audio ? '.opus' : '.png')
    try { writePreview(path, chunks.join('')) } catch (_) { return { error: 'image-write-failed' } }
    return { path, width: info.width, height: info.height }
  },
  stopAudio() {
    const playback = this.audioPlayback
    this.audioPlayback = undefined
    if (!playback) return
    clearTimeout(playback.timer)
    if (playback.player) try { playback.player.stop() } catch (_) {}
    this.removeWatchImage(playback.file)
  },
  async playAudio(messageId) {
    const alreadyPlaying = this.audioPlayback?.messageId === messageId && !this.audioPlayback.failed
    this.stopAudio()
    if (alreadyPlaying) { this.render(); return }
    const playback = { messageId, label: 'Caricamento…' }
    this.audioPlayback = playback
    const active = () => !this.destroyed && this.route === 'chat' && this.audioPlayback === playback
    const fail = reason => {
      if (!active()) return
      this.stopAudio()
      this.audioPlayback = { messageId, label: reason, failed: true }
      this.render()
    }
    this.render()
    const chatId = this.item.id
    const open = async container => {
      playback.file = await this.fetchWatchImage({ chatId, messageId, container }, active, true)
      if (!active()) { this.removeWatchImage(playback.file); return }
      if (!playback.file?.path) {
        const error = playback.file?.error
        if (error === 'audio-format' && container === 'raw') {
          await open('ogg')
          return
        }
        fail(error === 'audio-unavailable' ? 'A01 · Download audio'
          : error === 'audio-format' ? 'A02 · Formato audio' : 'A03 · Trasferimento audio')
        return
      }
      const retry = () => {
        if (!active()) return
        clearTimeout(playback.timer)
        const previous = playback.player
        playback.player = undefined
        if (previous) try { previous.stop() } catch (_) {}
        this.removeWatchImage(playback.file)
        if (container === 'ogg') fail('A04 · Lettore audio')
        else open('ogg')
      }
      try {
        const player = createMedia(mediaId.PLAYER)
        playback.player = player
        player.addEventListener(player.event.PREPARE, ok => {
          if (!active() || playback.player !== player) return
          if (ok === false) { retry(); return }
          clearTimeout(playback.timer)
          try { player.start() } catch (_) { retry(); return }
          playback.playing = true
          playback.label = 'Riproduzione…'
          this.render()
        })
        player.addEventListener(player.event.COMPLETE, () => {
          if (active() && playback.player === player) { this.stopAudio(); this.render() }
        })
        player.setSource(player.source.FILE, { file: 'data://' + playback.file.path })
        playback.timer = setTimeout(retry, 6000)
        player.prepare()
      } catch (_) { retry() }
    }
    await open('raw')
  },
  async mediaChunk(method, params, active) {
    let reply = {}
    for (let attempt = 0; attempt < 3 && active(); attempt++) {
      reply = await this.localRequest(method, params)
      if (reply.success || reply.data || !/^side-/.test(reply.error || '')) break
    }
    return reply
  },
  async loadChatPhoto(messageId) {
    const chatId = this.item.id
    const request = {}
    this.chatPhotos.set(messageId, request)
    this.imageLoading = request
    const result = await this.fetchWatchImage({ chatId, messageId, small: true },
      () => !this.destroyed && this.route === 'chat' && this.item?.id === chatId && this.imageLoading === request)
    if (this.imageLoading !== request) return
    this.imageLoading = undefined
    if (result) this.chatPhotos.set(messageId, result)
    else this.chatPhotos.delete(messageId)
    if (!this.destroyed && this.route === 'chat' && !this.keyboardOpen) this.render()
  },
  clearChatPhotos() {
    this.imageLoading = undefined
    for (const image of this.chatPhotos.values()) this.removeWatchImage(image)
    this.chatPhotos.clear()
  },
  removeWatchImage(image) {
    if (image?.path) try { rmSync({ path: image.path }) } catch (_) {}
  },
  clearImageViewer() {
    if (this.viewer) this.removeWatchImage(this.viewer.image)
    this.viewer = undefined
  },
  drawLocalImage(image, x, y) {
    this.widgets.push(ui.createWidget(ui.widget.IMG, {
      x, y, w: image.width, h: image.height, src: 'data://' + image.path,
    }))
  },
  async openImageViewer(params) {
    const viewer = { params }
    this.viewer = viewer
    this.open('image-viewer', this.item)
    viewer.image = await this.fetchWatchImage(params, () => !this.destroyed && this.viewer === viewer)
    if (this.viewer === viewer) this.render()
  },
  renderImageViewer() {
    const { image, params } = this.viewer
    const back = () => this.back()
    if (image?.path) {
      this.drawLocalImage(image, Math.floor((390 - image.width) / 2), Math.floor((450 - image.height) / 2))
    } else {
      this.text(image?.error ? 'Foto non disponibile · ' + image.error : 'Caricamento foto…', 40, 170, 310, 110, 20, color.muted,
        { align_h: ui.align.CENTER_H })
    }
    this.iconButton('header-back', 30, 34, 50, 50, back)
    if (params.photo && image?.path) {
      this.button(this.galleryKind === 'sticker' ? 'Invia sticker' : 'Invia foto', 102, 392, 186, 49, () => {
        this.back()
        this.sendGalleryPhoto()
      }, true)
    }
  },
  async mediaSend(method, params) {
    let result = await this.localRequest(method, params)
    const id = result.id
    if (!id) return result
    for (let attempt = 0; attempt < 30 && !this.destroyed; attempt++) {
      await new Promise(resolve => setTimeout(resolve, 2000))
      if (this.destroyed) break
      result = await this.localRequest('MEDIA_RESULT', { id })
      if (!result.pending) return result
    }
    return { error: 'media-result-unavailable' }
  },
  location() {
    this.header('Posizione')
    if (this.liveUntil) {
      const remaining = Math.max(0, Math.ceil((this.liveUntil - Date.now()) / 1000))
      this.text('Posizione in tempo reale · demo', 36, 122, 318, 46, 19, color.accent)
      this.text(String(Math.ceil(remaining / 60)) + ' min rimanenti', 36, 176, 318, 65, 27)
      this.button('Interrompi demo', 35, 341, 320, 56, () => this.stopLive(), true)
      return
    }
    const message = this.coordinates
      ? 'GPS orologio' + (this.demo ? ' · solo anteprima locale' : '') + '\n' + this.coordinates.latitude.toFixed(5) + ', ' + this.coordinates.longitude.toFixed(5)
      : this.gpsText || 'Visualizza un punto GPS o prova il timer della condivisione.'
    this.text(message, 35, 113, 320, 121, 21, color.text, { text_style: ui.text_style.WRAP })
    this.button(this.gps ? 'Annulla ricerca GPS' : 'Posizione attuale', 35, 245, 320, 54, () => {
      if (this.gps) {
        this.stopGps()
        this.gpsText = ''
        this.render()
      } else this.startGps()
    }, true)
    if (!this.demo && this.coordinates) {
      this.button(this.sendingLocation ? 'Invio in corso…' : 'Invia posizione', 35, 316, 320, 54,
        () => this.sendCurrentLocation(), true)
    }
    if (this.demo) this.button('Tempo reale · demo', 35, 316, 320, 54, () => {
      this.stopGps()
      this.open('live')
    })
  },
  async sendCurrentLocation() {
    if (this.sendingLocation || !this.coordinates || !this.item?.id) return
    const chatId = this.item.id
    this.sendingLocation = true
    this.render()
    const reply = await this.localRequest('SEND_MSG', { chatId, ...this.coordinates })
    this.sendingLocation = false
    if (this.destroyed || this.route !== 'location' || this.item?.id !== chatId) return
    if (reply.success) {
      this.coordinates = undefined
      this.gpsText = 'Posizione inviata'
    } else {
      this.coordinates = undefined
      this.gpsText = 'Invio non confermato. Controlla in WhatsApp.'
    }
    this.render()
  },
  live() {
    this.header('Tempo reale')
    this.text('Scegli una durata per la simulazione.', 35, 109, 320, 66, 20, color.muted,
      { text_style: ui.text_style.WRAP })
    for (const [index, minutes] of [15, 60, 480].entries()) {
      const label = minutes < 60 ? minutes + ' minuti' : minutes === 60 ? '1 ora' : '8 ore'
      this.button(label, 35, 184 + 69 * index, 320, 55, () => {
        this.liveUntil = Date.now() + minutes * 60000
        this.liveTimer = setTimeout(() => this.stopLive(), minutes * 60000)
        this.back()
      }, index === 0)
    }
  },
  stopLive() {
    clearTimeout(this.liveTimer)
    this.liveTimer = undefined
    this.liveUntil = undefined
    if (!this.destroyed && this.route === 'location') this.render()
  },
  startGps() {
    this.coordinates = undefined
    try {
      const gps = new Geolocation()
      if (typeof gps.getEnabled === 'function' && !gps.getEnabled()) throw new Error('Position disabled')
      this.gps = gps
      this.gpsText = 'Ricerca GPS in corso. Tieni il Bip 6 all’aperto.'
      this.onGps = () => {
        if (this.gps !== gps || gps.getStatus() !== 'A') return
        const latitude = gps.getLatitude()
        const longitude = gps.getLongitude()
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
          || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return
        this.coordinates = { latitude, longitude }
        this.stopGps()
        this.render()
      }
      gps.onChange(this.onGps)
      this.gpsTimer = setTimeout(() => {
        this.stopGps()
        this.gpsText = 'Nessuna posizione GPS. Controlla il permesso o riprova all’aperto.'
        this.render()
      }, 45000)
      gps.start()
    } catch (_) {
      this.stopGps()
      this.gpsText = 'GPS non disponibile. Controlla il permesso nell’orologio.'
    }
    this.render()
  },
  stopGps() {
    clearTimeout(this.gpsTimer)
    if (!this.gps) return
    try { this.gps.offChange(this.onGps) } catch (_) {}
    try { this.gps.stop() } catch (_) {}
    this.gps = undefined
  },
  emoji() {
    this.header('Emoji')
    const icons = this.emojiGroup ? ['☕','🌊','🍕','🌙','🌻','🎵','⚡','✨','💚','🎈','📷','🙌']
      : ['😀','😂','😍','😎','😭','👍','❤️','🙏','🔥','🎉','👏','🙂']
    icons.forEach((emoji, index) => this.button(emoji, 30 + (index % 4) * 84, 114 + Math.floor(index / 4) * 79, 78, 70, () => {
      this.draft = (this.draft + emoji).slice(0, 500)
      this.back()
      if (this.route === 'attach') this.back()
    }, false, 33))
    this.iconButton('emoji-faces', 32, 371, 155, 54, () => { this.emojiGroup = 0; this.render() }, !this.emojiGroup)
    this.iconButton('emoji-symbols', 203, 371, 155, 54, () => { this.emojiGroup = 1; this.render() }, Boolean(this.emojiGroup))
  },
  voice() {
    if (!this.demo) {
      this.renderRecorder()
      return
    }
    this.header('Messaggio vocale')
    this.text('Simulazione', 35, 108, 320, 28, 16, color.muted, { align_h: ui.align.CENTER_H })
    const levels = [9, 18, 33, 23, 40, 16, 29, 10, 10, 22, 38, 17, 35, 22, 14, 8]
    levels.forEach((height, index) => {
      const x = index < 8 ? 39 + index * 10 : 278 + (index - 8) * 10
      this.box(x, 214 - Math.floor(height / 2), 3, height, index % 2 ? color.accent : 0x176449, 1)
    })
    this.box(132, 151, 126, 126, color.accent, 63)
    this.box(136, 155, 118, 118, color.selected, 59)
    this.symbol('voice-mic', 169, 188, 52)
    const seconds = this.voiceSeconds || 0
    this.text('0:' + ('0' + seconds).slice(-2), 104, 286, 182, 50, 31, color.text, { align_h: ui.align.CENTER_H })
    this.iconButton('voice-dismiss', 40, 359, 56, 56, () => { this.stopVoice(); this.back() })
    this.iconButton(this.voiceTimer ? 'voice-stop' : 'voice-start', 167, 359, 56, 56, () => {
      if (this.voiceTimer) this.stopVoice()
      else this.tickVoice()
      this.render()
    })
    this.iconButton('voice-use', 294, 359, 56, 56, () => {
      if (!this.voiceSeconds) return
      this.draft = 'Vocale demo · ' + this.voiceSeconds + ' s'
      this.stopVoice()
      this.back()
      if (this.route === 'attach') this.back()
    }, true)
  },
  renderRecorder() {
    this.header('Messaggio vocale')
    const active = this.voicePhase === 'recording'
    const levels = [9, 18, 33, 23, 40, 16, 29, 10, 10, 22, 38, 17, 35, 22, 14, 8]
    levels.forEach((height, index) => {
      const x = index < 8 ? 39 + index * 10 : 278 + (index - 8) * 10
      this.box(x, 189 - Math.floor(height / 2), 3, height, active && index % 2 ? color.accent : 0x176449, 1)
    })
    this.box(132, 126, 126, 126, color.accent, 63)
    this.box(136, 130, 118, 118, color.selected, 59)
    this.symbol('voice-mic', 169, 163, 52)
    const seconds = active ? Math.min(15, Math.floor((Date.now() - this.voiceStartedAt) / 1000)) : this.voiceSeconds || 0
    this.text('0:' + String(seconds).padStart(2, '0'), 104, 258, 182, 44, 31, color.text, { align_h: ui.align.CENTER_H })
    this.text(this.voiceStatus || 'Registra con il microfono del Bip 6.', 34, 299, 322, 51, 15, color.muted,
      { text_style: ui.text_style.WRAP, align_h: ui.align.CENTER_H })
    this.iconButton('voice-dismiss', 40, 359, 56, 56, () => this.back())
    if (!this.voiceSending && !['starting', 'stopping'].includes(this.voicePhase)) {
      this.iconButton(active ? 'voice-stop' : 'voice-start', 167, 359, 56, 56,
        () => active ? this.finishRecording() : this.requestMicrophone())
    }
    if (this.voicePhase === 'ready' && !this.voiceSending) {
      this.iconButton('voice-use', 294, 359, 56, 56, () => this.sendRecording(), true)
    }
  },
  requestMicrophone() {
    const permissions = ['device:os.mic']
    if (this.micPrompt) return
    const status = () => queryPermission({ permissions })?.[0]
    try {
      const before = status()
      if (before === 2) { this.startRecording(); return }
      this.micPrompt = true
      const finish = granted => {
        this.micPrompt = false
        if (this.destroyed || this.route !== 'voice') return
        if (granted) this.startRecording()
        else {
          this.voiceStatus = 'V03 · Permesso microfono negato.'
          this.render()
        }
      }
      const request = requestPermission({ permissions, callback: result => finish(result?.[0] === 2 || status() === 2) })
      if (request === 2) finish(true)
      if (request === 1) {
        if (before === 1 && status() !== 2) {
          this.micPrompt = false
          this.voiceStatus = 'V10 · Zepp OS non espone il permesso microfono.'
          this.render()
        } else finish(status() === 2)
      }
    } catch (_) {
      this.micPrompt = false
      this.voiceStatus = 'V10 · Zepp OS non espone il permesso microfono.'
      this.render()
    }
  },
  startRecording(attempt = 0) {
    this.stopVoice()
    this.recordingFile = 'voice-' + Date.now() + '.opus'
    let stage = 'create'
    try {
      const recorder = this.mediaRecorder || createMedia(mediaId.RECORDER)
      if (!recorder) {
        if (attempt < 2) {
          this.voicePhase = 'starting'
          this.voiceStatus = 'Avvio del microfono…'
          this.voiceTimer = setTimeout(() => {
            if (!this.destroyed && this.route === 'voice') this.startRecording(attempt + 1)
          }, 600)
        } else {
          this.stopVoice()
          this.voiceStatus = 'V11 · Zepp OS non ha restituito il registratore.'
        }
        this.render()
        return
      }
      this.mediaRecorder = recorder
      this.recorder = recorder
      stage = 'format'
      try {
        recorder.setFormat(codec.OPUS, { target_file: 'data://' + this.recordingFile })
      } catch (error) {
        if (/permission|denied/i.test(String(error))) throw error
        recorder.setFormat(codec.OPUS, { target_file: this.recordingFile })
      }
      this.voiceEvents = typeof recorder.addEventListener === 'function' && recorder.event?.START !== undefined
        && recorder.event?.STOP !== undefined
      this.voicePhase = 'starting'
      this.voiceStatus = 'Avvio del microfono…'
      const started = (ok = true) => {
        if (this.recorder !== recorder) return
        clearTimeout(this.voiceTimer)
        if (ok !== true) {
          this.stopVoice()
          this.voiceStatus = 'V01 · Il Bip 6 non ha avviato il microfono.'
        } else {
          this.voicePhase = 'recording'
          this.voiceStartedAt = Date.now()
          this.voiceStatus = 'Registrazione in corso · max 15 s'
          this.voiceTimer = setTimeout(() => this.finishRecording(), 15000)
          const tick = () => {
            if (this.voicePhase !== 'recording' || this.destroyed || this.route !== 'voice') return
            this.render()
            this.voiceClockTimer = setTimeout(tick, 1000)
          }
          this.voiceClockTimer = setTimeout(tick, 1000)
        }
        this.render()
      }
      const stopped = () => {
        if (this.recorder !== recorder) return
        clearTimeout(this.voiceTimer)
        this.waitVoiceFile(recorder, 0)
      }
      this.voiceStopped = stopped
      if (this.voiceEvents && this.recorderWithListeners !== recorder) {
        try {
          recorder.addEventListener(recorder.event.START, ok => this.recorderStarted?.(ok))
          recorder.addEventListener(recorder.event.STOP, () => this.voiceStopped?.())
          this.recorderWithListeners = recorder
        } catch (_) {
          this.voiceEvents = false
        }
      }
      this.recorderStarted = started
      stage = 'start'
      this.voiceTimer = setTimeout(() => {
        if (this.recorder !== recorder) return
        this.stopVoice()
        this.voiceStatus = 'V02 · Nessuna risposta dal microfono.'
        this.render()
      }, 4000)
      recorder.start()
      if (!this.voiceEvents) started()
    } catch (error) {
      this.stopVoice()
      const detail = String(error?.message || error || '').replace(/[\r\n]/g, ' ').slice(0, 60)
      this.voiceStatus = /permission|denied/i.test(detail)
        ? 'V03 · Permesso microfono negato.' : 'V04/' + stage + ' · ' + (detail || 'Errore Zepp OS')
    }
    this.render()
  },
  waitVoiceFile(recorder, attempt) {
    if (this.destroyed || this.route !== 'voice' || this.recorder !== recorder) return
    let data
    for (const path of [this.recordingFile, 'data://' + this.recordingFile]) {
      try { data = readFileSync({ path }) } catch (_) {}
      if (data?.byteLength >= 9) break
    }
    if (!(data?.byteLength >= 9) && attempt < 8) {
      this.voiceTimer = setTimeout(() => this.waitVoiceFile(recorder, attempt + 1), 300)
      return
    }
    this.recorder = undefined
    this.recorderStarted = undefined
    this.voiceBytes = data?.byteLength >= 9 ? new Uint8Array(data) : undefined
    this.voicePhase = this.voiceBytes ? 'ready' : undefined
    this.voiceStatus = this.voiceBytes ? 'Vocale pronto. Premi Invia.' : 'V06 · File vocale vuoto o non leggibile.'
    this.render()
  },
  finishRecording() {
    clearTimeout(this.voiceTimer)
    clearTimeout(this.voiceClockTimer)
    this.voiceSeconds = Math.min(15, Math.floor((Date.now() - this.voiceStartedAt) / 1000))
    this.voicePhase = 'stopping'
    this.voiceStatus = 'Salvataggio del vocale…'
    this.voiceTimer = setTimeout(() => {
      this.stopVoice()
      this.voiceStatus = 'V05 · Impossibile salvare il vocale.'
      this.render()
    }, 3500)
    try {
      this.recorder?.stop()
      if (!this.voiceEvents) {
        clearTimeout(this.voiceTimer)
        const stopped = this.voiceStopped
        this.voiceTimer = setTimeout(stopped, 700)
      }
    } catch (_) {}
    this.render()
  },
  async sendRecording() {
    if (this.voiceSending || this.voicePhase !== 'ready') return
    const bytes = this.voiceBytes
    if (!bytes || bytes.length < 9 || bytes.length > 300000) {
      this.voiceStatus = 'V06 · File vocale vuoto o non leggibile.'
      this.render()
      return
    }
    const chatId = this.item.id
    const uploadId = String(Date.now()) + '-' + String(++sequence)
    this.voiceUploadId = uploadId
    this.voiceSending = true
    this.voiceStatus = 'Trasferimento al telefono…'
    this.render()
    let count = 0, uploadError
    for (let offset = 0; offset < bytes.length; offset += voiceChunkBytes) {
      if (this.voiceUploadId !== uploadId || this.destroyed) return
      const reply = await this.mediaChunk('VOICE_CHUNK', { uploadId, index: count++,
        chunk: encodeAudio(bytes.subarray(offset, offset + voiceChunkBytes)) },
      () => !this.destroyed && this.voiceUploadId === uploadId)
      if (!reply.success) { uploadError = reply.error || 'no-response'; break }
    }
    if (this.voiceUploadId !== uploadId || this.destroyed) return
    const result = uploadError ? {} : await this.mediaSend('SEND_VOICE', { chatId, uploadId, count })
    if (this.voiceUploadId !== uploadId || this.destroyed) return
    this.stopVoice()
    this.voiceStatus = result.success ? 'Vocale inviato.'
      : uploadError ? 'V07 · ' + uploadError + ' · ' + count
        : result.error === 'invalid-request' ? 'V08 · Formato vocale non riconosciuto.'
          : 'V09 · Invio non confermato. Controlla in WhatsApp.'
    this.render()
  },
  tickVoice() {
    this.voiceTimer = setTimeout(() => {
      this.voiceTimer = undefined
      if (this.destroyed || this.route !== 'voice') return
      this.voiceSeconds = Math.min(59, (this.voiceSeconds || 0) + 1)
      if (this.voiceSeconds < 59) this.tickVoice()
      this.render()
    }, 1000)
  },
  stopVoice() {
    clearTimeout(this.voiceTimer)
    clearTimeout(this.voiceClockTimer)
    this.voiceTimer = undefined
    if (this.demo) return
    this.voiceSeconds = 0
    const recorder = this.recorder
    this.recorder = undefined
    this.voicePhase = undefined
    this.voiceStatus = ''
    this.voiceUploadId = undefined
    this.voiceSending = false
    if (recorder) try { recorder.stop() } catch (_) {}
    this.voiceBytes = undefined
    if (this.recordingFile) try { rmSync({ path: this.recordingFile }) } catch (_) {}
    this.recordingFile = undefined
  },
  photo() {
    this.header(this.item?.title || 'Foto demo')
    this.widgets.push(ui.createWidget(ui.widget.IMG, {
      x: 40, y: this.photoExpanded ? 112 : 117, w: 310, h: this.photoExpanded ? 294 : 232,
      src: this.photoExpanded ? 'demo-coast-zoom.png' : 'demo-coast.png',
    }))
    if (this.photoExpanded) {
      this.iconButton('photo-collapse', 298, 362, 52, 50, () => { this.photoExpanded = false; this.render() }, true)
      return
    }
    this.text('Foto demo', 44, 350, 230, 28, 16, color.muted)
    this.button('Usa foto', 41, 382, 171, 49, () => {
      this.draft = 'Foto demo'
      this.back()
      if (this.route === 'gallery') this.back()
      if (this.route === 'attach') this.back()
    }, true, 17)
    this.iconButton('photo-expand', 295, 377, 55, 54, () => { this.photoExpanded = true; this.render() })
  },
  updates() {
    for (const [i, tab] of ['Stati', 'Canali', 'Community'].entries()) {
      this.button(tab, 28 + i * 112, 175, 109, 48, () => { this.updateTab = tab; this.render() }, this.updateTab === tab, 15)
    }
    if (this.updateTab === 'Community') {
      this.row(provider.community.title, '2 gruppi', 232, () => this.open('community'))
      return
    }
    const items = this.updateTab === 'Stati' ? provider.statuses : provider.channels
    items.forEach((item, i) => this.row(item.title, item.body, 232 + i * 64, () => this.open('detail', item)))
  },
  settings() {
    this.header('Impostazioni')
    this.row(this.demo ? 'Modalità companion' : 'Modalità demo', '', 106, () => {
      this.demo = !this.demo
      this.filter = 0
      this.offset = 0
      this.query = ''
      this.back()
    })
    this.row('Prova tastiera', '', 174, () => this.keyboard('', value => {
      this.notice = value.trim() ? 'Testo ricevuto dall’app' : 'Testo vuoto'
      this.render()
    }))
    this.row('Diagnostica', '', 242, () => {
      this.probeText = 'Verifica il collegamento con l’app Zepp.'
      this.open('probe')
    })
    this.row('Test archivio', '', 310, () => this.open('storage'))
    this.text('v0.9 Beta · MIT', 35, 389, 320, 38, 18, color.muted)
  },
  async testStorage(operation) {
    if (this.storagePending) return
    this.storagePending = true
    this.storageText = 'Test in corso…'
    this.render()
    try {
      const reply = await this.transportRequest({ method: STORAGE_PROBE, params: { operation } })
      const messages = {
        written: 'Record salvato. Puoi riavviare il telefono e poi leggere la prova.',
        verified: 'Record recuperato. Chiave errata rifiutata.',
        cleared: 'Record di prova cancellato.',
        missing: 'Record assente. Salvalo prima della lettura.',
        'invalid-record': 'Record alterato o non leggibile.',
        'wrong-key-accepted': 'Errore: chiave errata accettata.',
        'storage-error': 'Zepp non ha salvato o cancellato il record.',
        unavailable: 'Archivio o Web Crypto non disponibile.',
        'runtime-error': 'Zepp non ha completato il test di archivio.',
        busy: 'Il telefono sta ancora eseguendo un test.',
      }
      this.storageText = messages[reply && reply.status] || 'Risposta inattesa dal telefono.'
    } catch (_) {
      this.storageText = 'Il telefono non ha restituito il risultato.'
    } finally {
      this.storagePending = false
      if (!this.destroyed && this.route === 'storage') this.render()
    }
  },
  async testTransport(advanced = false) {
    if (this.transportPending) return
    this.transportPending = true
    this.transportText = 'Connessione in corso…'
    this.render()
    try {
      const start = await this.transportRequest({ method: TRANSPORT, params: { advanced } })
      if (!start || start.version !== 1 || !Number.isInteger(start.id)) throw new Error('Start failed')
      this.transportText = advanced
        ? 'Blocca il telefono ora. Il test attende 15 secondi prima del secondo invio.'
        : 'Telefono raggiunto. Attendo il risultato…'
      if (this.route === 'transport') this.render()
      let reply
      const attempts = advanced ? 12 : 7
      for (let i = 0; i < attempts && !this.destroyed; i += 1) {
        await new Promise(resolve => setTimeout(resolve, advanced ? 2000 : 1100))
        if (this.destroyed) return
        reply = await this.transportRequest({ method: TRANSPORT_STATUS, params: { id: start.id } })
        if (!reply || reply.version !== 1 || reply.status !== 'pending') break
      }
      const outcomes = {
        ok: 'WebSocket riuscito. Il telefono ha ricevuto la frase inviata.',
        unavailable: 'WebSocket non disponibile sul telefono.',
        timeout: 'Il server non ha risposto in tempo.',
        'connection-error': 'Connessione WebSocket fallita.',
        'send-error': 'Il telefono non è riuscito a inviare la frase.',
        'unexpected-reply': 'Il server ha restituito una risposta inattesa.',
        closed: 'La connessione si è chiusa prima della risposta.',
        pending: 'Il telefono ha avviato il test, ma non ha ancora un esito.',
        'test-lost': 'Il telefono ha perso il test. Riprova con Zepp aperta.',
        'timer-unavailable': 'Il runtime Zepp non espone il timer per il test.',
        'runtime-error': 'Il runtime Zepp ha interrotto il test.',
      }
      const result = reply && reply.version === 1 && outcomes[reply.status]
      this.transportText = typeof result === 'string' ? result : 'Risposta diagnostica non valida.'
      if (advanced && reply && reply.version === 1) {
        const network = {
          ok: 'Binario e pausa 15 s: OK',
          'binary-mismatch': 'Primo frame binario inatteso',
          'idle-mismatch': 'Binario OK, secondo frame inatteso',
          'idle-timeout': 'Binario OK, pausa senza risposta',
          'idle-closed': 'Binario OK, socket chiuso in pausa',
        }
        const flags = reply.crypto
        const flag = key => flags[key] === true ? 'OK' : 'NO'
        const details = flags && typeof flags === 'object'
          ? 'SHA-256 ' + flag('sha256') + '   HMAC ' + flag('hmac') + '\nGCM ' + flag('gcm') + '   CBC ' + flag('cbc') + '   CTR ' + flag('ctr')
          : 'Web Crypto: esito assente'
        this.transportText = (network[reply.status] || this.transportText) + '\n\n' + details
      }
    } catch (_) {
      this.transportText = this.transportText === 'Connessione in corso…'
        ? 'Il telefono non ha confermato l’avvio. Apri Zepp e riprova.'
        : 'Il telefono ha confermato l’avvio, ma il collegamento si è interrotto.'
    } finally {
        this.transportPending = false
      if (!this.destroyed && this.route === 'transport') this.render()
    }
  },
  async transportRequest(payload) {
    let timer
    try {
      const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('Timeout')), 3500)
      })
      return await Promise.race([this.request(payload), timeout])
    } finally {
      clearTimeout(timer)
    }
  },
  async probe() {
    if (this.probing) return
    this.probing = true
    this.probeText = 'Verifica in corso…'
    this.render()
    try {
      const timeout = new Promise((_, reject) => {
        this.probeTimer = setTimeout(() => reject(new Error('Timeout')), 4500)
      })
      const reply = await Promise.race([this.request({ method: PROBE }), timeout])
      if (!reply || reply.version !== 1 || !reply.capabilities) throw new Error('Risposta non valida')
      const labels = { fetch: 'Fetch', webSocket: 'WebSocket', subtleCrypto: 'Web Crypto', secureRandom: 'Numeri sicuri', node: 'Node.js', wasm: 'Esecuzione WASM', utf8: 'Codec UTF-8', bigint: 'BigInt' }
      this.probeText = Object.keys(labels).map(key => labels[key] + '  ' + (reply.capabilities[key] ? 'sì' : 'no')).join('\n')
    } catch (_) {
      this.probeText = 'Il Side Service non risponde. Verifica che il telefono sia connesso e riprova.'
    } finally {
      clearTimeout(this.probeTimer)
      this.probing = false
      if (!this.destroyed && this.route === 'probe') this.render()
    }
  },
}))
