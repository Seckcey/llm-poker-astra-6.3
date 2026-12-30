import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'

// Only reachable inside the web container. The SSH worker attaches via
// docker exec. No listener on the public web port can join this channel.
export function listenForWorker() {
  let current
  const pending = new Map()
  createServer(socket => {
    if (current) return socket.destroy()
    current = socket
    const reader = createInterface({ input: socket })
    reader.on('line', line => {
      try {
        const { id, body, status } = JSON.parse(line)
        pending.get(id)?.resolve(new Response(JSON.stringify(body), { status }))
      } catch {
        socket.destroy()
      }
    })
    socket.on('error', () => socket.destroy())
    socket.on('close', () => {
      current = null
      for (const task of pending.values()) task.reject(new Error('Worker disconnected'))
    })
    socket.write('{"ready":true}\n')
  }).listen(3091, '127.0.0.1')

  return function relay(url, { signal, body }) {
    if (!current) return Promise.reject(new Error('No inference worker'))
    const id = randomUUID()
    const path = new URL(url).pathname
    let abort
    return new Promise((resolve, reject) => {
      abort = () => reject(signal.reason)
      signal.throwIfAborted()
      signal.addEventListener('abort', abort, { once: true })
      pending.set(id, { resolve, reject })
      current.write(JSON.stringify({ id, path, payload: body ? JSON.parse(body) : null }) + '\n')
    }).finally(() => {
      signal.removeEventListener('abort', abort)
      pending.delete(id)
    })
  }
}
