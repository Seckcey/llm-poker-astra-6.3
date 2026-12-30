import { createServer } from 'node:http'
import { timingSafeEqual } from 'node:crypto'
import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { createMatch, play, publicMatch, revealPair, summary } from './match.js'
import { benchmark } from './benchmark.js'
import { PLAYERS, choose } from './players.js'

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.svg': 'image/svg+xml' }

async function loadMatches(directories) {
  const saved = new Map()
  for (const directory of directories) {
    for (const name of await readdir(directory)) {
      if (!name.endsWith('.json')) continue
      const match = JSON.parse(await readFile(join(directory, name), 'utf8'))
      if (match.status === 'complete') saved.set(match.id, match)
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

export async function buildServer({ dataDir, examples, key, ollama, timeoutMs, pace, request = fetch }) {
  await mkdir(dataDir, { recursive: true })
  const matches = await loadMatches([examples, dataDir].filter(Boolean))
  let busy = false
  let scores
  const ordered = () => [...matches.values()].sort((a, b) => b.created.localeCompare(a.created))
  async function run(match) {
    try {
      await play(match, { ollama, pace, decide: args => choose({ ...args, request }), onEvent: event => {
        if (event?.state.result) scores = undefined
      } })
      await writeFile(join(dataDir, match.id + '.json'), JSON.stringify(match), { flag: 'wx', mode: 0o600 })
    } catch {
      console.error('Match or archive failed for', match.id)
      match.status = 'failed'
    } finally {
      busy = false
      scores = undefined
    }
  }

  return createServer(async (req, res) => {
    res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'")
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
      if (pathname === '/api/matches' && req.method === 'POST') {
        if (!authorized(req, key)) return fail(401, 'A valid controller key is required.')
        if (!req.headers['content-type']?.startsWith('application/json')) return fail(415, 'Send JSON.')
        let match
        try {
          match = createMatch(await readSettings(req), timeoutMs)
        } catch {
          return fail(400, 'Choose a mode, two different players and 1 to 100 pairs.')
        }
        if (busy) return fail(409, 'A match is already running.')
        busy = true
        try {
          const available = (await (await request(ollama + '/api/tags', {
            signal: AbortSignal.timeout(9000)
          })).json()).models
          const models = match.settings.players.filter(p => p !== PLAYERS[2])
          if (models.some(model => !available.some(item => item.name === model))) throw new Error()
          match.settings.modelDigests = Object.fromEntries(available.filter(m => models.includes(m.name))
            .map(m => [m.name, m.digest]))
        } catch {
          busy = false
          return fail(503, 'Ollama or a selected model is unavailable.')
        }
        matches.set(match.id, match)
        scores = undefined
        void run(match)
        return send(201, summary(match))
      }
      if (req.method !== 'GET') return fail(405, 'Read-only endpoint.')
      if (pathname === '/health') return send(200, { status: 'ok' })
      if (pathname === '/api/matches') return send(200, ordered().map(summary))
      if (pathname === '/api/benchmark') return send(200, scores ??= benchmark(ordered()))
      const route = pathname.match(/^\/api\/matches\/([a-f0-9-]+)(?:\/(reveal|export|benchmark))?$/)
      if (route) {
        const match = matches.get(route[1])
        if (!match) return fail(404, 'Match not found.')
        if (route[2] === 'benchmark') return send(200, benchmark([match]))
        if (route[2] === 'reveal') {
          const cards = revealPair(match, Number(searchParams.get('pair')))
          return cards ? send(200, cards) : fail(403, 'Both hands must finish before replay reveal.')
        }
        if (route[2] === 'export') {
          res.setHeader('Content-Disposition', 'attachment; filename="model-poker-' + match.id + '.json"')
          return send(200, publicMatch(match, { reveal: searchParams.get('reveal') === '1' }))
        }
        const from = Number(searchParams.get('from') ?? 0)
        if (!Number.isSafeInteger(from) || from < 0) return fail(400, 'Invalid event index.')
        return send(200, publicMatch(match, { from }))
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
      if (error.code === 'ENOENT') return fail(404, 'Not found.')
      return fail(500, 'Could not complete this request.')
    }
  })
}
