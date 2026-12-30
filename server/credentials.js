import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { LABS, LabError, listModels, parseCloudPlayer } from './catalog.js'
import { cloudDecision } from './cloud.js'

const algorithm = 'aes-256-gcm'
const lifetime = 5 * 60 * 1000

// Catch recognizable keys pasted into the wrong provider's form before any request.
function knownProvider(secret) {
  if (secret.startsWith('sk-ant-')) return 'anthropic'
  if (/^sk-(?:proj-|svcacct-)/.test(secret)) return 'openai'
  if (secret.startsWith('xai-')) return 'xai'
  if (/^(?:AIza|AQ\.)/.test(secret)) return 'google'
}

function keyFor(controller, provider, salt) {
  return hkdfSync('sha256', controller, salt, 'model-poker/v1/' + provider, 32)
}

function seal(controller, provider, value) {
  const salt = randomBytes(16)
  const nonce = randomBytes(12)
  const cipher = createCipheriv(algorithm, keyFor(controller, provider, salt), nonce)
  const encrypted = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
  return Buffer.concat([salt, nonce, cipher.getAuthTag(), encrypted])
}

function unseal(controller, provider, record) {
  const derived = keyFor(controller, provider, record.subarray(0, 16))
  const decipher = createDecipheriv(algorithm, derived, record.subarray(16, 28))
  decipher.setAuthTag(record.subarray(28, 44))
  return Buffer.concat([decipher.update(record.subarray(44)), decipher.final()]).toString('utf8')
}

export async function openLabs({ dataDir, controller, configured = {}, request = fetch }) {
  const directory = join(dataDir, '.providers')
  await mkdir(directory, { recursive: true, mode: 0o700 })
  const records = new Map()
  const changing = new Set()
  for (const id of Object.keys(LABS)) {
    const path = join(directory, id + '.enc')
    const record = { id, path, key: configured[id]?.trim(), managed: !!configured[id]?.trim() }
    if (!record.managed) {
      try {
        record.key = unseal(controller, id, await readFile(path))
      } catch (error) {
        if (error.code !== 'ENOENT') record.locked = true
      }
    }
    records.set(id, record)
  }

  async function catalog(id, refresh = false) {
    const record = records.get(id)
    if (record.locked) throw new LabError(409, 'Saved key cannot be opened. Reconnect this lab.')
    if (!record.key) throw new LabError(409, 'Connect ' + LABS[id].name + ' in API keys first.')
    if (!refresh && record.models && record.expires > Date.now()) return record.models
    if (!record.pending) {
      record.pending = listModels(id, record.key, request).then(models => {
        record.models = models
        record.expires = Date.now() + lifetime
        return models
      }).finally(() => { record.pending = null })
    }
    return record.pending
  }

  async function describe(id, refresh = false) {
    const record = records.get(id)
    const info = { id, connected: !!record.key || !!record.locked, managed: record.managed, models: [] }
    if (info.connected) {
      try {
        const models = await catalog(id, refresh)
        info.models = models.map(({ id, efforts }) => ({ id, efforts }))
      } catch (error) {
        info.error = error instanceof LabError ? error.message : 'Could not load models.'
      }
    }
    return info
  }

  async function change(id, operation, data) {
    const current = records.get(id)
    if (!current || current.managed) throw new LabError(403, 'This key is managed on the server.')
    if (changing.has(id)) throw new LabError(409, 'A change is already in progress.')
    changing.add(id)
    try {
      if (operation === 'DELETE') {
        if (data.confirm !== id) throw new LabError(400, 'Confirm disconnection.')
        if (current.key || current.locked) await unlink(current.path)
        records.set(id, { id, path: current.path, managed: false })
      } else {
        if ((current.key || current.locked) && data.replace !== true) throw new LabError(409, 'Confirm key replacement.')
        const secret = typeof data.key === 'string' ? data.key.trim() : ''
        if (!/^[!-~]{12,2048}$/.test(secret) || secret === controller) throw new LabError(400, 'Enter a valid lab API key.')
        const owner = knownProvider(secret)
        if (owner && owner !== id) throw new LabError(400, 'This looks like a key for a different lab.')
        const models = await listModels(id, secret, request)
        const temporary = current.path + '.' + randomUUID()
        await writeFile(temporary, seal(controller, id, secret), { mode: 0o600, flag: 'wx' })
        await rename(temporary, current.path)
        records.set(id, { id, path: current.path, managed: false, key: secret, models, expires: Date.now() + lifetime })
      }
      return await describe(id)
    } finally {
      changing.delete(id)
    }
  }

  // Capture a private connection for the running match. Replacing a credential
  // cannot silently switch the billing account between the two legs.
  async function prepare(players) {
    const connections = new Map()
    await Promise.all(players.map(async player => {
      const spec = parseCloudPlayer(player)
      if (!spec) return
      const record = records.get(spec.provider)
      const models = await catalog(spec.provider)
      const metadata = models.find(item => item.id === spec.model)
      if (!metadata?.efforts.includes(spec.effort)) throw new LabError(400, 'Choose a listed model and a supported effort.')
      connections.set(player, { spec, metadata, key: record.key })
    }))
    return (player, system, input, signal) => cloudDecision(connections.get(player), system, input, signal, request)
  }

  return {
    describeAll: () => Promise.all([...records.keys()].map(id => describe(id))),
    refresh: id => describe(id, true), change, prepare
  }
}
