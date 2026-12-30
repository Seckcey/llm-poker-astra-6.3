import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { LABS, normalizeCatalog } from '../server/catalog.js'
import { cloudDecision } from '../server/cloud.js'
import { buildServer } from '../server/http.js'

const inventory = {
  openai: { data: [{ id: 'gpt-5.4-mini' }, { id: 'gpt-4.1' }, { id: 'gpt-image-1' }] },
  anthropic: { data: [{ id: 'claude-sonnet-4-6', capabilities: {
    effort: { supported: true, low: { supported: true }, high: { supported: true } },
    thinking: { types: { adaptive: { supported: true } } }
  } }, { id: 'claude-opus-4-7' }] },
  xai: { data: [{ id: 'grok-4.6', capabilities: { reasoning_effort: ['high', 'xhigh'] } }] },
  google: { models: [{ name: 'models/gemini-3.1-pro-preview', thinking: true }], nextPageToken: 'more' }
}

function simulatedLabs() {
  const calls = []
  const keys = Object.fromEntries(Object.keys(LABS).map(id => [id, randomBytes(32).toString('hex')]))
  async function request(url, options) {
    const lab = Object.keys(LABS).find(id => url.startsWith(LABS[id].base + '/'))
    const auth = options.headers
    const token = auth['x-api-key'] ?? auth['x-goog-api-key'] ?? auth.Authorization?.slice(7)
    if (!lab || keys[lab] !== token || url.includes(token) || options.redirect !== 'error') {
      return Response.json({ error: token }, { status: 401 })
    }
    if (!options.body) {
      if (url.includes('pageToken=more')) return Response.json({ models: [{ name: 'models/gemini-2.5-flash' }] })
      return Response.json(inventory[lab])
    }
    const body = JSON.parse(options.body)
    const input = JSON.parse(body.messages?.[0].content ?? body.contents?.[0].parts[0].text ??
      (Array.isArray(body.input) ? body.input[1].content : body.input))
    calls.push({ lab, path: new URL(url).pathname, body, input })
    const bet = input.street === 'Flop' && input.legalActions.find(id => id.startsWith('bet_to_'))
    const action = bet || (input.costToCall ? 'call' : 'check')
    const text = JSON.stringify({ action, gesture: bet ? 'tap' : 'count' })
    if (lab === 'anthropic') return Response.json({ content: [{ type: 'text', text }] })
    if (body.contents) return Response.json({ candidates: [{ content: { parts: [{ text }] } }] })
    if (lab === 'google') return Response.json({ steps: [{ type: 'model_output', content: [{ type: 'text', text }] }] })
    return Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text }] }] })
  }
  return { request, keys, calls }
}

async function fixture(t) {
  const dataDir = await mkdtemp(join(tmpdir(), 'poker-cloud-'))
  const key = randomBytes(32).toString('hex')
  const { keys, request, calls } = simulatedLabs()
  let localCalls = 0
  async function launch(overrides = {}) {
    const server = await buildServer({
      dataDir, key, pace: 0, cloudRequest: request,
      request: () => { localCalls++; throw new Error() }, ...overrides
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return async (path, method = 'GET', data, authorized = true) => {
      const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/' + path, {
        method, body: JSON.stringify(data),
        headers: { 'Content-Type': 'application/json', ...(authorized ? { Authorization: 'Bearer ' + (overrides.key ?? key) } : {}) }
      })
      const raw = await response.text()
      assert.ok([key, ...Object.values(keys)].every(secret => !raw.includes(secret)))
      return { status: response.status, value: JSON.parse(raw) }
    }
  }
  t.after(() => assert.equal(localCalls, 0))
  return { dataDir, keys, key, launch, calls }
}

async function playPair(api, players) {
  const result = await api('matches', 'POST', { players, mode: 'tells', pairs: 1 })
  assert.equal(result.status, 201)
  const path = 'matches/' + result.value.id + '/export?reveal=1'
  for (let n = 0; n < 100; n++) {
    const { value } = await api(path, 'GET', undefined, false)
    if (value.status === 'complete') return value
    await delay(5)
  }
  assert.fail('Match did not finish')
}

test('controller can connect, verify, reload, rotate and disconnect keys without returning them', async t => {
  const { launch, keys, key, dataDir } = await fixture(t)
  const api = await launch()
  const path = 'labs/openai'
  for (const method of ['GET', 'PUT', 'DELETE']) {
    assert.equal((await api(path, method, method === 'GET' ? undefined : {}, false)).status, 401)
  }
  assert.equal((await api('labs', 'GET', undefined, false)).status, 401)
  assert.equal((await api('labs/unknown')).status, 404)
  assert.equal((await api(path, 'PUT', { key })).status, 400)
  assert.equal((await api(path, 'PUT', { key: 'sk-ant-' + keys.anthropic })).status, 400)
  const bad = await api(path, 'PUT', { key: keys.xai })
  assert.equal(bad.status, 422)
  assert.equal((await api(path)).value.connected, false)
  const saved = await api(path, 'PUT', { key: keys.openai })
  assert.equal(saved.value.models.length, 2)
  const encrypted = await readFile(join(dataDir, '.providers', 'openai.enc'))
  assert.ok(!encrypted.includes(keys.openai))
  const after = await launch()
  assert.deepEqual((await after(path)).value, saved.value)
  const wrong = await launch({ key: randomBytes(32).toString('hex') })
  assert.match((await wrong(path)).value.error, /cannot be opened/)
  assert.equal((await after(path, 'PUT', { key: keys.openai })).status, 409)
  assert.equal((await after(path, 'PUT', { key: keys.xai, replace: true })).status, 422)
  assert.deepEqual((await after(path)).value, saved.value)
  keys.openai = randomBytes(32).toString('hex')
  assert.equal((await after(path, 'PUT', { key: keys.openai, replace: true })).status, 200)
  const updated = await launch()
  assert.deepEqual((await updated(path)).value, saved.value)
  assert.equal((await updated(path, 'DELETE', {})).status, 400)
  assert.equal((await updated(path, 'DELETE', { confirm: 'openai' })).value.connected, false)
  const final = await launch({ configured: { google: keys.google } })
  assert.equal((await final(path)).value.connected, false)
  assert.equal((await final('labs/google')).value.managed, true)
  assert.equal((await final('labs/google', 'DELETE', { confirm: 'google' })).status, 403)
})

test('catalog respects effort metadata, pagination and compatible text model limits', async t => {
  const { launch, keys } = await fixture(t)
  const api = await launch({ configured: keys })
  const { value } = await api('labs')
  const catalog = Object.fromEntries(value.map(item => [item.id, item.models]))
  assert.deepEqual(catalog.openai.map(m => m.id), ['gpt-5.4-mini', 'gpt-4.1'])
  assert.deepEqual(catalog.openai[1].efforts, ['default'])
  assert.deepEqual(catalog.anthropic[0].efforts, ['default', 'low', 'high'])
  assert.deepEqual(catalog.xai[0].efforts, ['default', 'high', 'xhigh'])
  assert.equal(catalog.google[1].id, 'gemini-2.5-flash')
  assert.deepEqual(normalizeCatalog('anthropic', [{ id: 'claude-opus-4-5' }])[0].efforts,
    ['default', 'low', 'medium', 'high'])
  for (const model of ['openai:gpt-4.1:high', 'google:gemini-missing:default', 'xai:grok-4.6:low',
    'anthropic:claude-sonnet-4-6:max', 'openai:../malformed:default', 'unknown:test:high']) {
    assert.equal((await api('matches', 'POST', { players: [model, 'baseline:check-call'] })).status, 400)
  }
  const disconnected = await launch()
  assert.equal((await disconnected('matches', 'POST', {
    players: ['openai:gpt-4.1:default', 'baseline:check-call']
  })).status, 409)
})

test('all four labs play paired hands with selected efforts, scoped prompts and safe exports', async t => {
  const { launch, keys, calls, key, dataDir } = await fixture(t)
  const api = await launch({ configured: keys })
  for (const players of [
    ['openai:gpt-5.4-mini:high', 'anthropic:claude-sonnet-4-6:low'],
    ['xai:grok-4.6:xhigh', 'google:gemini-3.1-pro-preview:medium'],
    ['google:gemini-2.5-flash:low', 'openai:gpt-4.1:default'],
    ['openai:gpt-5.4-mini:high', 'openai:gpt-5.4-mini:low']
  ]) {
    const match = await playPair(api, players)
    assert.equal(match.done, 1)
    assert.deepEqual(match.settings.lineup.map(p => [p.provider, p.model, p.effort].join(':')), players)
    assert.deepEqual(match.events.at(-1).seats, [...players].reverse())
    assert.equal(match.events.filter(e => e.kind === 'decision' && !e.fallback).length, 16)
    assert.equal(match.events.filter(e => e.gesture === 'tap' && e.move.action === 'bet').length, 2)
    const archive = await readFile(join(dataDir, match.id + '.json'), 'utf8')
    assert.ok([key, ...Object.values(keys)].every(secret => !archive.includes(secret)))
  }
  assert.equal(calls.length, 64)
  for (const { input, body } of calls) {
    assert.equal(input.yourCards.length, 2)
    for (const field of ['deck', 'holes', 'seed', 'players', 'key']) assert.ok(!(field in input))
    const schema = body.output_config?.format?.schema ?? body.text?.format.schema ??
      body.generationConfig?.responseJsonSchema ?? body.response_format.schema
    assert.deepEqual(schema.properties.action.enum, input.legalActions)
    assert.deepEqual(schema.properties.gesture.enum, input.gestures)
  }
  const first = id => calls.find(call => call.lab === id)
  assert.equal(first('openai').body.reasoning.effort, 'high')
  assert.equal(first('anthropic').body.output_config.effort, 'low')
  assert.equal(first('anthropic').body.thinking.type, 'adaptive')
  assert.equal(first('xai').body.reasoning.effort, 'xhigh')
  assert.equal(first('google').body.generation_config.thinking_level, 'medium')
  assert.equal(calls.find(c => c.path.endsWith(':generateContent')).body.generationConfig.thinkingConfig.thinkingBudget, 512)
  assert.ok(!('reasoning' in calls.find(c => c.body.model === 'gpt-4.1').body))
  const scores = (await api('benchmark', 'GET', undefined, false)).value
  assert.equal(scores.length, 4)
  assert.ok(scores.every(group => group.rows.every(row => row.accepted === 8 && row.fallbacks === 0)))
  assert.notEqual(scores[3].rows[0].model, scores[3].rows[1].model)
})

test('cloud HTTP errors and timeouts produce safe fallbacks without upstream details', async t => {
  const { launch, keys } = await fixture(t)
  const api = await launch({ configured: keys, cloudRequest: async (url, opts) =>
    opts.body ? Response.json({ error: keys.openai }, { status: 429 }) : Response.json(inventory.openai) })
  const match = await playPair(api, ['openai:gpt-4.1:default', 'baseline:check-call'])
  const failures = match.events.filter(e => e.fallback)
  assert.ok(failures.every(e => e.fallback === 'OpenAI HTTP 429' && e.gesture === 'still'))
  assert.deepEqual(failures.map(e => e.move.id), ['fold', 'check', 'check', 'check', 'check'])
  const result = await cloudDecision({
    spec: { provider: 'openai', model: 'gpt-4.1', effort: 'default' }, metadata: {}, key: keys.openai
  }, 'test', {}, AbortSignal.abort(), async (url, options) => options.signal.throwIfAborted())
  assert.equal(result.cause, 'OpenAI timeout')
})
