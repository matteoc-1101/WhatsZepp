const chats = [
  { id: 'vale', title: 'Valentina', preview: 'Ci vediamo alla stazione?', time: '18:42', unread: 2, color: 0x3c6d66, favorite: true },
  { id: 'esc', title: 'Escursioni', preview: 'Luca · Porto la mappa', time: '17:08', unread: 1, color: 0x635380, group: true },
  { id: 'omar', title: 'Omar', preview: 'Grazie per le foto!', time: '14:26', color: 0x775943 },
  { id: 'ann', title: 'Annunci del quartiere', preview: 'Sabato apre la biblioteca.', time: '10:15', color: 0x365b77, group: true },
]

export function createDemoProvider() {
  const messages = {
    vale: [{ body: 'Il treno parte alle nove.', time: '18:38' }, { body: 'Va bene, arrivo prima.', time: '18:40', outgoing: true }, { body: 'Ci vediamo alla stazione?', time: '18:42' }],
    esc: [{ body: 'Porto la mappa.', sender: 'Luca', time: '17:08' }],
    omar: [{ body: 'Grazie per le foto!', time: '14:26' }],
    ann: [{ body: 'Sabato apre la biblioteca.', sender: 'Sara', time: '10:15' }],
  }
  const conversations = chats.map(chat => ({ ...chat }))
  const sent = new Map()
  return {
    capabilities: { demo: true, realPairing: false, calling: false, media: false },
    list({ query = '', filter = 'Tutte', offset = 0, limit = 3 } = {}) {
      const normalized = query.trim().toLowerCase()
      return conversations.filter(chat => chat.title.toLowerCase().includes(normalized)
        && (filter !== 'Non lette' || chat.unread)
        && (filter !== 'Gruppi' || chat.group)
        && (filter !== 'Preferiti' || chat.favorite)).slice(offset, offset + limit)
    },
    read(id) {
      return Object.prototype.hasOwnProperty.call(messages, id) ? messages[id].slice() : []
    },
    send(id, body, requestId) {
      if (!Object.prototype.hasOwnProperty.call(messages, id) || typeof body !== 'string'
        || typeof requestId !== 'string' || !requestId || !body.trim() || body.length > 500) return false
      if (sent.has(requestId)) {
        const previous = sent.get(requestId)
        return previous.id === id && previous.body === body
      }
      const time = 'Ora'
      messages[id].push({ body: body.trim(), time, outgoing: true })
      const index = conversations.findIndex(chat => chat.id === id)
      const [chat] = conversations.splice(index, 1)
      conversations.unshift({ ...chat, preview: body.trim(), time, unread: 0 })
      sent.set(requestId, { id, body })
      return true
    },
    community: { title: 'Vita di quartiere', description: 'Incontri e attività della zona', groups: ['ann', 'esc'] },
    channels: [{ title: 'Sentieri locali', body: 'Domenica riapre il sentiero del lago.', time: '11:20', reaction: '👍 8' }],
    statuses: [{ title: 'Valentina', body: 'Ultimo treno verso casa 🌙', time: '18:02' }],
    calls: [{ title: 'Omar', detail: 'Vocale ricevuta · 14:05' }, { title: 'Valentina', detail: 'Video persa · Ieri' }],
  }
}
