import sharp from 'sharp'
import { fileURLToPath } from 'node:url'

const target = new URL('../assets/bip6/', import.meta.url)
const shapes = {
  play: '<path d="M8 5v14l12-7z" fill="currentColor" stroke="none"/>',
  logo: '<path d="M5 18l-1 3 4-1a9 9 0 1 0-3-2z"/><path d="M8 10h8m-8 4h5"/>',
  chat: '<path d="M20 11.5a8 7 0 0 1-8 7c-1 0-2 0-3-.4L5 20l1-4a6 6 0 0 1-2-4.5a8 7 0 0 1 16 0z"/><path d="M8 11h8m-8 3h5"/>',
  status: '<path d="M17 5a8 8 0 1 0 2 11M20 7v5m-2.5-2.5h5"/>',
  call: '<path d="M7 3 4 5c-2 3 2 9 6 13 3 2 7 4 9 2l2-3-5-3-2 2c-2-1-5-4-6-6l2-2z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
  settings: '<path d="M4 6h16M4 12h16M4 18h16"/><circle cx="9" cy="6" r="2" fill="CURRENT_BG"/><circle cx="15" cy="12" r="2" fill="CURRENT_BG"/><circle cx="9" cy="18" r="2" fill="CURRENT_BG"/>',
  back: '<path d="m15 4-8 8 8 8"/>',
  receipts: '<path d="m2 12 4 4L16 6m-4 10L22 6"/>',
  'check-sent': '<path d="m5 12 5 5L20 7"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  plus: '<path d="M12 4v16M4 12h16"/>',
  mic: '<rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11v1a7 7 0 0 0 14 0v-1M12 19v3m-3 0h6"/>',
  send: '<path d="m3 4 18 8-18 8 3-8-3-8Zm3 8h9"/>',
  sticker: '<path d="M5 3h14a2 2 0 0 1 2 2v10l-6 6H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM15 21v-4a2 2 0 0 1 2-2h4M8 9h.01M14 9h.01M8 13c1.5 2 4.5 2 6 0"/>',
  camera: '<path d="M4 7h3l2-3h6l2 3h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2z"/><circle cx="12" cy="14" r="4"/>',
  gallery: '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="9" r="1.5"/><path d="m4 17 4-4 3 3 4-5 5 6"/>',
  pin: '<path d="M20 10c0 5-8 11-8 11S4 15 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="2.5"/>',
  smile: '<circle cx="12" cy="12" r="9"/><path d="M8 14c2 4 6 4 8 0M9 9h.01M15 9h.01"/>',
  quick: '<path d="m9 5-6 6 6 6m-6-6h10a6 6 0 0 1 6 6v2"/>',
  filter: '<path d="M3 5h18l-7 7v6l-4 2v-8z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  expand: '<path d="M4 9V4h5m6 0h5v5m0 6v5h-5m-6 0H4v-5"/>',
  collapse: '<path d="M3 9h6V3m6 0v6h6m0 6h-6v6m-6 0v-6H3"/>',
  trash: '<path d="M4 6h16m-13 0 1 15h8l1-15M9 6V3h6v3m-4 4v7m2-7v7"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/>',
  symbols: '<path d="m12 2 2.4 6.6L21 11l-6.6 2.4L12 20l-2.4-6.6L3 11l6.6-2.4z"/>',
  group: '<circle cx="9" cy="8" r="3"/><path d="M3 19v-2a6 6 0 0 1 12 0v2m1-14a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
}
const controls = [
  ['audio-play', 'play', 46, 40], ['audio-stop', 'stop', 46, 40],
  ['reaction', 'smile', 46, 48],
  ['home-chat', 'chat', 108, 53, 'Chat'], ['home-status', 'status', 108, 53, 'Stato'], ['home-call', 'call', 108, 53, 'Chiamate'],
  ['home-search', 'search', 55, 52], ['home-settings', 'settings', 52, 50],
  ['header-back', 'back', 50, 50], ['chat-back', 'back', 49, 51],
  ['chat-add', 'plus', 55, 53], ['chat-mic', 'mic', 55, 53], ['chat-send', 'send', 55, 53],
  ['home-filter', 'filter', 54, 50], ['home-clear', 'close', 54, 50],
  ['attach-emoji', 'smile', 163, 48, 'Emoji'], ['attach-quick', 'quick', 163, 48, 'Risposte rapide'],
  ['emoji-faces', 'smile', 155, 54, 'Faccine'], ['emoji-symbols', 'symbols', 155, 54, 'Simboli'],
  ['voice-dismiss', 'trash', 56, 56], ['voice-start', 'mic', 56, 56],
  ['voice-stop', 'stop', 56, 56], ['voice-use', 'send', 56, 56],
  ['sticker-smile', 'smile', 108, 84], ['sticker-symbols', 'symbols', 108, 84], ['sticker-chat', 'chat', 108, 84],
  ['photo-expand', 'expand', 55, 54], ['photo-collapse', 'collapse', 52, 50],
]
const accent = '#31edaa'
const variants = [
  ['normal', '#19191c', '#f7f7f8'],
  ['active', '#10392c', accent],
  ['pressed', '#21483b', accent],
]
function icon(shape, x, y, size, tint, background) {
  return `<g transform="translate(${x} ${y}) scale(${size / 24})" color="${tint}" fill="none" stroke="${tint}"
    stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${shapes[shape].replaceAll('CURRENT_BG', background)}</g>`
}
async function render(name, width, height, markup) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${markup}</svg>`
  await sharp(Buffer.from(svg)).png().toFile(fileURLToPath(new URL(name + '.png', target)))
}
await Promise.all([
  ...[40, 92].flatMap(height => ['clear', 'pressed'].map(state => render(
    'row-' + height + '-' + state, 342, height,
    `<rect width="342" height="${height}" rx="14" fill="${state === 'pressed' ? '#38383e' : 'transparent'}"/>`,
  ))),
  ...controls.flatMap(([name, shape, width, height, label]) => variants.map(([variant, background, tint]) => {
    const size = label ? 20 : 26
    const textWidth = label ? label.length * 8.1 : 0
    const left = label ? Math.max(8, (width - size - 6 - textWidth) / 2) : (width - size) / 2
    const textMarkup = label ? `<text x="${left + size + 6}" y="${height / 2 + 5.5}" fill="${tint}"
      font-family="Arial,sans-serif" font-size="16">${label}</text>` : ''
    return render('ctl-' + name + '-' + variant, width, height,
      `<rect width="${width}" height="${height}" rx="${Math.floor(height / 2)}" fill="${background}"/>`
      + icon(shape, left, (height - size) / 2, size, tint, background) + textMarkup)
  })),
  ...[
    ['logo', 42, accent], ['sticker', 44, '#31c8ff'], ['gallery', 44, '#b195ff'],
    ['mic', 44, accent], ['pin', 44, '#ff6879'], ['voice-mic', 52, '#d7fff1', 'mic'],
    ['receipts', 18, '#31edaa'], ['next', 20, '#a5a5ad'], ['group', 30, '#f7f7f8'],
    ['check-sent', 26, '#a5a5ad'], ['check-delivered', 26, '#a5a5ad', 'receipts'],
    ['check-read', 26, '#53bdeb', 'receipts'],
  ].map(([name, size, tint, shape]) => render('symbol-' + name, size, size, icon(shape || name, 0, 0, size, tint, '#000000'))),
])
