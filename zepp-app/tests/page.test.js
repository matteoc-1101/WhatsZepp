import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemoProvider } from '../providers/demo.js'
import { defaultReplies, locale } from '../shared/preferences.js'
import { translate } from '../shared/strings.js'
import { PROBE, TRANSPORT, TRANSPORT_STATUS } from '../shared/probe.js'

const code = readFileSync(new URL('../page/index.js', import.meta.url), 'utf8')
  .replace(/^import .*$/gm, '')

function mount({ demo = true, request, permission = {} } = {}) {
  const widgets = new Set()
  let keyboard
  let page
  let gpsCallback
  let gpsStopped = false
  runInNewContext(code, {
    Geolocation: class {
      start() {}
      stop() { gpsStopped = true }
      onChange(callback) { gpsCallback = callback }
      offChange() { gpsCallback = undefined }
      getStatus() { return 'A' }
      getLatitude() { return 45.12345 }
      getLongitude() { return 9.12345 }
    },
    BasePage: options => options,
    Page: options => { page = options },
    createDemoProvider, defaultReplies, locale, translate, PROBE, TRANSPORT, TRANSPORT_STATUS, setTimeout, clearTimeout,
    ...permission,
    onGesture() {}, offGesture() {}, GESTURE_RIGHT: 1,
    ui: {
      widget: { FILL_RECT: 1, TEXT: 2, BUTTON: 3, IMG: 4 },
      setStatusBarVisible(visible) { assert.equal(visible, false) },
      align: { CENTER_V: 1, CENTER_H: 2 },
      text_style: { WRAP: 1 },
      inputType: { CHAR: 1 },
      createWidget(_, options) {
        assert.ok(options.x >= 0 && options.x + options.w <= 390)
        assert.ok(options.y >= 0 && options.y + options.h <= 450)
        widgets.add(options)
        return options
      },
      deleteWidget: options => widgets.delete(options),
      createKeyboard: options => { keyboard = options },
      deleteKeyboard: () => { keyboard = undefined },
    },
  })
  page.demo = demo
  if (request) page.request = request
  page.build()
  return {
    page,
    fixGps: () => gpsCallback(),
    gpsStopped: () => gpsStopped,
    visible: label => [...widgets].some(widget => widget.text === label || widget.src === label),
    click(label) {
      const items = [...widgets]
      const text = items.find(widget => widget.text === label || widget.src === label)
      const target = items.find(widget => (widget.text === label || widget.normal_src === label) && widget.click_func)
        || (text && items.find(widget => widget.click_func && widget.x <= text.x && widget.x + widget.w > text.x
          && widget.y <= text.y && widget.y + widget.h > text.y))
      assert.ok(target, label)
      target.click_func()
    },
    input(value) { keyboard.onComplete(null, { data: value }) },
    cancel() { keyboard.onCancel() },
  }
}

test('chiede il permesso del microfono e avvia il registratore solo dopo il consenso', () => {
  let prompt
  let starts = 0
  const app = mount({
    permission: {
      queryPermission: () => [0],
      requestPermission: options => { prompt = options; return 0 },
    },
  })
  app.page.route = 'voice'
  app.page.startRecording = () => { starts++ }
  app.page.requestMicrophone()
  assert.equal(prompt.permissions[0], 'device:os.mic')
  assert.equal(starts, 0)
  prompt.callback([0])
  assert.equal(starts, 0)
  app.page.requestMicrophone()
  prompt.callback([2])
  assert.equal(starts, 1)
  app.page.onDestroy()
})

test('distingue il timeout di avvio del Side Service da una disconnessione BLE', async () => {
  const errors = [1, 2]
  const app = mount({
    request() { return Promise.reject({ code: errors.shift() }) },
  })
  app.page.route = 'probe'
  await app.page.probeCompanion()
  assert.ok(app.visible('Z12 · Il Bip 6 risulta scollegato da Zepp'))
  assert.deepEqual(errors, [])
  app.page.onDestroy()
})

test('ordina le chat tra pagine e mostra la data solo per i giorni precedenti', async () => {
  const today = new Date()
  today.setHours(12, 34, 0, 0)
  const yesterday = new Date(today)
  yesterday.setDate(yesterday.getDate() - 1)
  const epoch = date => date.getTime() / 1000
  const app = mount({
    demo: false,
    request({ params }) {
      return params.offset === 0
        ? { items: [{ id: '1', name: 'Ieri', timestamp: epoch(yesterday) }], more: true }
        : { items: [{ id: '2', name: 'Oggi', timestamp: today.getTime() }] }
    },
  })
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(app.page.localChats[0].title, 'Oggi')
  assert.equal(app.page.localChats[0].time, '12:34')
  const two = value => String(value).padStart(2, '0')
  assert.equal(app.page.localChats[1].time, two(yesterday.getDate()) + '/' + two(yesterday.getMonth() + 1) + ' 12:34')
  app.page.onDestroy()
})

test('carica chat e messaggi dal companion e invia il testo composto', async () => {
  const requests = []
  const chatId = '123@s.whatsapp.net'
  const app = mount({
    demo: false,
    request(payload) {
      requests.push(payload)
      if (payload.method === 'GET_CHATS') {
        return payload.params.offset === 0
          ? { items: [{ id: chatId, name: 'Chat dal telefono', lastMessage: 'Anteprima' }], more: true }
          : { items: [{ id: '456@s.whatsapp.net', name: 'Seconda chat' }], more: false }
      }
      assert.equal(payload.params.chatId, chatId)
      if (payload.method === 'GET_MESSAGES') return { items: [{ text: 'Testo dal telefono' }] }
      assert.equal(payload.params.text, 'Risposta dal Bip')
      return { success: true }
    },
  })
  const flush = () => new Promise(resolve => setImmediate(resolve))
  await flush()
  assert.ok(app.visible('Seconda chat'))
  app.click('Chat dal telefono')
  await flush()
  assert.ok(app.visible('Testo dal telefono'))
  app.click('Messaggio…')
  app.input('Risposta dal Bip')
  app.click('ctl-chat-send-active.png')
  await flush()
  assert.equal(app.page.draft, '')
  assert.deepEqual(requests.map(request => request.method),
    ['GET_CHATS', 'GET_CHATS', 'GET_MESSAGES', 'SEND_MSG', 'GET_MESSAGES', 'GET_CHATS', 'GET_CHATS'])
  app.page.onDestroy()
})

test('naviga fra sezioni, filtri e pagine a 390 × 450', () => {
  const app = mount()
  app.click('Altre chat')
  assert.ok(app.visible('Prime chat'))
  app.click('Prime chat')
  app.click('ctl-home-status-normal.png')
  app.click('Canali')
  app.click('Sentieri locali')
  assert.ok(app.visible('Domenica riapre il sentiero del lago.'))
  app.click('ctl-header-back-normal.png')
  app.click('Community')
  app.click('Vita di quartiere')
  app.click('Annunci')
  assert.ok(app.visible('Sabato apre la biblioteca.'))
})

test('conferma e annulla input nativo con adattatore simulato', () => {
  const app = mount()
  app.click('ctl-home-search-active.png')
  app.cancel()
  assert.equal(app.page.query, '')
  app.click('ctl-home-search-active.png')
  app.input('Valentina')
  assert.equal(app.page.query, 'Valentina')
  app.click('ctl-home-settings-normal.png')
  app.click('Prova tastiera')
  app.input('Caffè 123! 😊')
  assert.ok(app.visible('Testo ricevuto dall’app'))
})

test('mostra la risposta del Side Service e gestisce la perdita del trasporto', async () => {
  const app = mount()
  app.click('ctl-home-settings-normal.png')
  app.click('Diagnostica')
  app.page.request = async request => {
    assert.equal(request.method, PROBE)
    return { version: 1, capabilities: { fetch: true } }
  }
  await app.page.probe()
  assert.match(app.page.probeText, /Fetch  sì/)
  app.page.request = async () => { throw new Error('Disconnesso') }
  await app.page.probe()
  assert.match(app.page.probeText, /Side Service non risponde/)
})

test('il test WebSocket conferma subito l’avvio e legge poi il risultato', async () => {
  const app = mount()
  app.click('ctl-home-settings-normal.png')
  app.click('Diagnostica')
  app.click('Test WebSocket')
  const methods = []
  app.page.request = async request => {
    methods.push(request.method)
    if (request.method === TRANSPORT) return { version: 1, id: 42 }
    assert.equal(request.params.id, 42)
    return { version: 1, status: 'ok' }
  }
  await app.page.testTransport()
  assert.deepEqual(methods, [TRANSPORT, TRANSPORT_STATUS])
  assert.match(app.page.transportText, /WebSocket riuscito/)
})

test('apre allegati, usa emoji e mostra la foto dimostrativa', () => {
  const app = mount()
  app.click('Valentina')
  assert.ok(app.visible('Messaggio…'))
  app.click('ctl-chat-add-active.png')
  app.click('ctl-attach-emoji-normal.png')
  app.click('😀')
  assert.equal(app.page.draft, '😀')
  assert.equal(app.page.route, 'chat')
  app.click('ctl-chat-add-active.png')
  app.click('Galleria')
  app.click('Apri foto demo')
  assert.ok(app.visible('demo-coast.png'))
  app.click('ctl-photo-expand-normal.png')
  assert.ok(app.visible('demo-coast-zoom.png'))
  app.click('ctl-photo-collapse-active.png')
  app.click('Usa foto')
  assert.equal(app.page.draft, 'Foto demo')
  app.click('ctl-chat-add-active.png')
  app.click('Vocale demo')
  assert.ok(app.visible('Simulazione'))
  app.click('ctl-voice-start-normal.png')
  app.click('ctl-voice-dismiss-normal.png')
  assert.equal(app.page.voiceTimer, undefined)
})

test('mostra il GPS locale, simula la durata e apre gli sticker demo', () => {
  const app = mount()
  app.click('Valentina')
  app.click('ctl-chat-add-active.png')
  assert.equal(app.visible('Fotocamera demo'), false)
  app.click('Stickers')
  app.click('ctl-sticker-smile-normal.png')
  assert.equal(app.page.draft, 'Sticker demo: Sorriso')
  app.click('ctl-chat-add-active.png')
  app.click('Posizione')
  app.click('Posizione attuale')
  app.fixGps()
  assert.equal(app.gpsStopped(), true)
  assert.ok(app.visible('GPS orologio · solo anteprima locale\n45.12345, 9.12345'))
  app.click('Tempo reale · demo')
  app.click('15 minuti')
  assert.ok(app.page.liveUntil > Date.now())
  app.click('Interrompi demo')
  assert.equal(app.page.liveUntil, undefined)
  app.click('ctl-header-back-normal.png')
  assert.equal(app.page.coordinates, undefined)
})
