import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { createMatch, play, publicMatch, liveHand, revealPair, revealHand, summary } from './match.js'
import { isTournament } from './format.js'
import { inspectTurn } from './review.js'
import { benchmark, standings } from './benchmark.js'
import { PLAYERS, choose } from './players.js'
import { LABS, LabError } from './catalog.js'
import { openLabs } from './credentials.js'
import { monitorSource } from './source-check.js'

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }

async function loadMatches(directories) {
  const saved = new Map()
  for (const directory of directories) {
    for (const name of await readdir(directory)) {
      if (!name.endsWith('.json')) continue
      const match = JSON.parse(await readFile(join(directory, name), 'utf8'))
      if (match.status === 'complete' || (match.status === 'failed' && match.stopped === 'source')) saved.set(match.id, match)
    }
  }
  return saved
}

function authorized(req, key) {
  const value = Buffer.from(req.headers.authorization ?? '')
  const expected = Buffer.from('Bearer ' + key)
  return key.length >= 32 && value.length === expected.length && timingSafeEqual(value, expected)
}

async function readSettings(req) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > 4096) throw new Error('Too large')
  }
  const value = JSON.parse(body)
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new Error('Invalid payload')
  return value
}

export async function buildServer({ dataDir, examples, key, ollama, timeoutMs, pace, bridge = false,
  request = fetch, cloudRequest = fetch, configured, codeCheck }) {
  await mkdir(dataDir, { recursive: true })
  const labs = await openLabs({ dataDir, controller: key, configured, request: cloudRequest })
  const failures = new Map()
  const matches = await loadMatches([examples, dataDir].filter(Boolean))
  let busy = false
  let scores
  const ordered = () => [...matches.values()].sort((a, b) => b.created.localeCompare(a.created))
  async function run(match, cloud) {
    const monitor = codeCheck && monitorSource(match, codeCheck)
    const archive = () => writeFile(join(dataDir, match.id + '.json'), JSON.stringify(match), { flag: 'wx', mode: 0o600 })
    try {
      await play(match, { ollama, pace, checkSource: monitor?.check,
        decide: args => choose({ ...args, request, cloud, stopSignal: monitor?.signal }),
        onEvent: event => { if (event?.state.result) scores = undefined }
      })
      monitor?.close()
      await archive()
    } catch {
      console.error('Match or archive failed for', match.id)
      match.status = 'failed'
      if (match.stopped === 'source') await archive().catch(() => console.error('Alert archive failed for', match.id))
    } finally {
      monitor?.close()
      busy = false
      scores = undefined
    }
  }

  return createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Referrer-Policy', 'no-referrer')
    res.setHeader('Cache-Control', 'no-store')
    function send(code, value) {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(value))
    }
    const fail = (code, error) => send(code, { error })
    try {
      const { pathname, searchParams } = new URL(req.url, 'http://poker.invalid')
      const start = pathname === '/api/matches' && req.method === 'POST'
      const lab = pathname.match(/^\/api\/labs(?:\/([a-z]+))?$/)
      if (start || lab) {
        if (!authorized(req, key)) {
          const address = req.socket.remoteAddress
          const now = Date.now()
          for (const [ip, entry] of failures) if (entry.until <= now) failures.delete(ip)
          const entry = failures.get(address) ?? { count: 0, until: now + 900000 }
          if (failures.size < 4096) failures.set(address, entry)
          if (++entry.count > 10) return fail(429, 'Too many invalid controller attempts.')
          return fail(401, 'A valid controller key is required.')
        }
        if (lab?.[1] && !Object.hasOwn(LABS, lab[1])) return fail(404, 'Unknown lab.')
        if (lab && req.method === 'GET') {
          return send(200, lab[1] ? await labs.refresh(lab[1]) : await labs.describeAll())
        }
        if (!start && (!lab[1] || !['PUT', 'DELETE'].includes(req.method))) return fail(405, 'Unsupported operation.')
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') return fail(415, 'Send JSON.')
        let payload
        try { payload = await readSettings(req) }
        catch { return fail(400, 'Invalid JSON request.') }
        if (lab) {
          if (busy) return fail(409, 'Wait until the current match finishes to change keys.')
          return send(200, await labs.change(lab[1], req.method, payload))
        }
        let match, cloud
        try {
          match = createMatch(payload, timeoutMs)
        } catch {
          return fail(400, 'Choose a game type, two different players and valid match settings.')
        }
        if (busy) return fail(409, 'A match is already running.')
        if (codeCheck && !codeCheck()) return fail(503, 'Application code changed. The table is offline pending review.')
        busy = true
        try {
          cloud = await labs.prepare(match.settings.players)
          const models = match.settings.players.filter(p => PLAYERS.slice(0, 2).includes(p))
          if (models.length) {
            const inventory = await (await request(ollama + '/api/tags', {
              redirect: 'error', signal: AbortSignal.timeout(9000)
            })).json()
            if (bridge && isTournament(match.settings) && inventory.lastStand !== true) {
              throw new LabError(503, 'Update the external Ollama worker before starting Last Stand.')
            }
            const available = inventory.models
            if (models.some(model => !available.some(item => item.name === model))) throw new Error()
            match.settings.modelDigests = Object.fromEntries(available.filter(m => models.includes(m.name))
              .map(m => [m.name, m.digest]))
          }
        } catch (error) {
          busy = false
          if (error instanceof LabError) throw error
          return fail(503, 'Ollama or a selected model is unavailable.')
        }
        matches.set(match.id, match)
        scores = undefined
        void run(match, cloud)
        return send(201, summary(match))
      }
      if (req.method !== 'GET') return fail(405, 'Read-only endpoint.')
      if (pathname === '/health') return send(200, { status: 'ok' })
      if (pathname === '/api/matches') return send(200, ordered().map(summary))
      if (pathname === '/api/benchmark') return send(200, scores ??= benchmark(ordered()))
      if (pathname === '/api/standings') return send(200, standings(ordered()))
      const route = pathname.match(/^\/api\/matches\/([a-f0-9-]+)(?:\/(reveal|export|benchmark|standings|turn|live))?$/)
      if (route) {
        const match = matches.get(route[1])
        if (!match) return fail(404, 'Match not found.')
        if (route[2] === 'benchmark') return send(200, benchmark([match]))
        if (route[2] === 'standings') return send(200, standings([match]))
        if (route[2] === 'turn') {
          const raw = searchParams.get('event')
          if (!/^\d{1,8}$/.test(raw ?? '')) return fail(400, 'Invalid turn index.')
          const index = Number(raw)
          const event = match.events[index]
          if (event?.kind !== 'decision') return fail(404, 'No decision at this event.')
          if (event.hand !== liveHand(match)?.hand && !revealPair(match, event.pair) && !revealHand(match, event.hand)) {
            return fail(403, 'This turn is still locked for replay.')
          }
          const turn = inspectTurn(match, index)
          return turn ? send(200, turn) : fail(409, 'No verified model view for this event.')
        }
        if (route[2] === 'reveal') {
          const cards = isTournament(match.settings) ? revealHand(match, Number(searchParams.get('hand')))
            : revealPair(match, Number(searchParams.get('pair')))
          return cards ? send(200, cards) : fail(403, 'This deal is still locked for replay.')
        }
        if (route[2] === 'export') {
          res.setHeader('Content-Disposition', 'attachment; filename="model-poker-' + match.id + '.json"')
          return send(200, publicMatch(match, { reveal: searchParams.get('reveal') === '1' }))
        }
        const from = Number(searchParams.get('from') ?? 0)
        if (!Number.isSafeInteger(from) || from < 0) return fail(400, 'Invalid event index.')
        return send(200, publicMatch(match, { from, live: route[2] === 'live' }))
      }
      const path = pathname === '/' ? '/index.html' : pathname
      const type = types[extname(path)]
      if (!type || !/^\/[A-Za-z0-9_./-]+$/.test(path) || path.includes('..')) return fail(404, 'Not found.')
      const body = await readFile(join('dist', path))
      if (path.startsWith('/assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
      if (path.startsWith('/art/')) res.setHeader('Cache-Control', 'public, max-age=3600')
      res.writeHead(200, { 'Content-Type': type })
      res.end(body)
    } catch (error) {
      if (error instanceof LabError) return fail(error.status, error.message)
      if (error.code === 'ENOENT') return fail(404, 'Not found.')
      return fail(500, 'Could not complete this request.')
    }
  })
}
