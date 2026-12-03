const echoUrl = 'wss://ws.postman-echo.com/raw'
const binaryEchoUrl = 'wss://echo.websocket.org'
const sample = 'WhatsZepp transport test'

function isBinaryEcho(data, expected) {
  if (!(data instanceof ArrayBuffer)) return false
  const bytes = new Uint8Array(data)
  return bytes.length === expected.length && bytes.every((byte, index) => byte === expected[index])
}

export function checkTransport(Socket, timeoutMs = 6500, idleMs = 0) {
  if (typeof Socket !== 'function') return Promise.resolve('unavailable')

  if (typeof setTimeout !== 'function' || typeof clearTimeout !== 'function') {
    return Promise.resolve('timer-unavailable')
  }
  return new Promise(resolve => {
    let socket
    let idleTimer
    let binarySeen = false
    let sentFollowUp = false
    let finished = false
    const binary = new Uint8Array([0, 19, 128, 255])
    const followUp = new Uint8Array([255, 128, 19, 0])
    const finish = status => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      clearTimeout(idleTimer)
      if (socket) {
        try { socket.close() } catch (_) {}
      }
      resolve(status)
    }
    const send = payload => {
      try { socket.send(payload) } catch (_) { finish('send-error') }
    }
    const timer = setTimeout(() => finish(binarySeen ? 'idle-timeout' : 'timeout'), timeoutMs)
    try {
      socket = new Socket(idleMs ? binaryEchoUrl : echoUrl)
      if (idleMs) socket.binaryType = 'arraybuffer'
      socket.onopen = () => {
        if (!finished) send(idleMs ? binary.buffer : sample)
      }
      socket.onmessage = event => {
        if (finished) return
        if (!idleMs) {
          finish(event.data === sample ? 'ok' : 'unexpected-reply')
          return
        }
        if (typeof event.data === 'string' && event.data.indexOf('Request served by ') === 0) return
        if (!binarySeen) {
          if (!isBinaryEcho(event.data, binary)) {
            finish('binary-mismatch')
            return
          }
          binarySeen = true
          idleTimer = setTimeout(() => {
            sentFollowUp = true
            send(followUp.buffer)
          }, idleMs)
          return
        }
        if (sentFollowUp) finish(isBinaryEcho(event.data, followUp) ? 'ok' : 'idle-mismatch')
      }
      socket.onerror = () => finish(binarySeen ? 'idle-closed' : 'connection-error')
      socket.onclose = () => finish(binarySeen ? 'idle-closed' : 'closed')
    } catch (_) {
      finish('connection-error')
    }
  })
}
