import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { PLAYERS, SYSTEM, LAST_STAND_SYSTEM, GESTURES } from '../server/players.js'
import { toolSignal } from '../server/guard.js'

const [host, address, alias] = process.argv.slice(2)
if (!host || ![host, address, alias].filter(Boolean).every(s => /^[\w][\w.@-]*$/.test(s))) {
  throw new Error('Pass an SSH host name and optionally an address and known-hosts alias')
}
const args = ['-T', '-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=10', '-o', 'ServerAliveInterval=15', '-o', 'ServerAliveCountMax=3']
if (address) args.push('-o', 'HostName=' + address)
if (alias) args.push('-o', 'HostKeyAlias=' + alias)
args.push(host, 'docker exec -i astra-poker-web-1 node server/attach.js')
const local = 'http://127.0.0.1:11434'

// The remote side gets only a model inventory and constrained poker replies.
// Never forward arbitrary Ollama paths, options, models or tools.
async function answer({ path, payload }) {
  if (path === '/api/tags') {
    const result = await (await fetch(local + '/api/tags', { redirect: 'error', signal: AbortSignal.timeout(6000) })).json()
    return { lastStand: true, models: result.models.filter(m => PLAYERS.slice(0,2).includes(m.name))
      .map(({ name, digest }) => ({ name, digest })) }
  }
  if (path !== '/api/chat' || !PLAYERS.slice(0, 2).includes(payload.model)) throw new Error()
  const input = payload.messages[1].content
  if (typeof input !== 'string' || input.length > 6000) throw new Error()
  const { legalActions: actions, lastStand } = JSON.parse(input)
  const system = lastStand ? LAST_STAND_SYSTEM : SYSTEM
  if (payload.messages[0].content !== system) throw new Error()
  if (!Array.isArray(actions) || actions.length > 6 ||
    actions.some(a => !/^(?:fold|check|call|(?:bet|raise|all-in)_to_\d{1,3})$/.test(a))) throw new Error()
  const seed = payload.options.seed
  if (!Number.isSafeInteger(seed)) throw new Error()
  const response = await fetch(local + '/api/chat', {
    method: 'POST', signal: AbortSignal.timeout(60000), redirect: 'error',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: payload.model, stream: false, keep_alive: '2m',
      messages: [{role:'system', content:system}, {role:'user', content:input}],
      format: {type:'object', additionalProperties:false, required:['action','gesture'], properties:{
        action: {type:'string', enum:actions}, gesture:{type:'string',enum:GESTURES}
      }},
      options: { temperature: 0.8, num_predict: 64, num_ctx: 2048, num_thread: 2, seed }
    })
  })
  if (!response.ok) throw new Error()
  const result = await response.json()
  const blockedTool = toolSignal(result)
  if (blockedTool) return { blockedTool }
  return { message: { content: result.message.content } }
}

async function connectWorker() {
  const ssh = spawn('ssh', args, { windowsHide: true, stdio: ['pipe', 'pipe', 'inherit'] })
  ssh.stdin.on('error', () => {})
  const lines = createInterface({ input: ssh.stdout })
  for await (const line of lines) {
    const task = JSON.parse(line)
    if (task.ready) {
      console.log('Connected. Waiting for poker requests.')
      continue
    }
    let result
    try {
      result = { id: task.id, status: 200, body: await answer(task) }
    } catch {
      result = { id: task.id, status: 503, body: {} }
    }
    ssh.stdin.write(JSON.stringify(result) + '\n')
  }
  console.log('Worker disconnected.')
}
await connectWorker()
