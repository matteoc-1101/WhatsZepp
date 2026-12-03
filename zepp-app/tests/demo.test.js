import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createDemoProvider } from '../providers/demo.js'
import { checkWasm, runtimeCapabilities } from '../shared/probe.js'

test('ricerca, filtri e paginazione delle chat', () => {
  const demo = createDemoProvider()
  assert.equal(demo.list().length, 3)
  assert.equal(demo.list({ offset: 3 }).length, 1)
  assert.deepEqual(demo.list({ query: ' VAL ', filter: 'Non lette' }).map(chat => chat.id), ['vale'])
  assert.deepEqual(demo.list({ filter: 'Gruppi' }).map(chat => chat.id), ['esc', 'ann'])
  assert.deepEqual(demo.list({ filter: 'Preferiti' }).map(chat => chat.id), ['vale'])
})
test('invio locale idempotente e aggiornamento della lista', () => {
  const demo = createDemoProvider()
  assert.equal(demo.send('esc', 'Caffè ☕', '1'), true)
  assert.equal(demo.send('esc', 'Caffè ☕', '1'), true)
  assert.equal(demo.send('esc', 'Altro', '1'), false)
  assert.equal(demo.read('esc').length, 2)
  assert.equal(demo.list()[0].preview, 'Caffè ☕')
  assert.equal(demo.list()[0].unread, 0)
})
test('rifiuta richieste invalide e isola le nuove istanze', () => {
  const demo = createDemoProvider()
  assert.equal(demo.send('__proto__', 'A', '1'), false)
  assert.equal(demo.send('vale', '  ', '2'), false)
  assert.equal(demo.send('vale', 'A'.repeat(501), '3'), false)
  assert.equal(demo.send('vale', 'A', '4'), true)
  assert.equal(createDemoProvider().read('vale').length, 3)
})
test('gruppi della community e dati dimostrativi', () => {
  const demo = createDemoProvider()
  assert.ok(demo.community.groups.every(id => demo.list({ filter: 'Gruppi' }).some(chat => chat.id === id)))
  assert.ok(demo.channels.length && demo.statuses.length && demo.calls.length)
  assert.equal(demo.capabilities.realPairing, false)
})
test('la diagnostica espone solo indicatori booleani', () => {
  const flags = runtimeCapabilities()
  assert.equal(flags.node, true)
  assert.ok(Object.values(flags).every(flag => typeof flag === 'boolean'))
})

test('esegue un modulo WASM minimo e segnala un runtime assente o guasto', () => {
  assert.equal(checkWasm(WebAssembly), true)
  assert.equal(checkWasm(undefined), false)
  assert.equal(checkWasm({ Module: class { constructor() { throw new Error('Incompatibile') } } }), false)
})
