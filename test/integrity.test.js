import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { setTimeout as delay } from 'node:timers/promises'
import { buildServer } from '../server/http.js'
import { createMatch, play, publicMatch } from '../server/match.js'
import { choose, GESTURES, PLAYERS, turnInput } from '../server/players.js'
import { deal, legalMoves, startHand } from '../server/dealer.js'
import { turnIsScoped } from '../server/guard.js'
import { cloudDecision } from '../server/cloud.js'
import { reviewMatch } from '../server/review.js'

test('outbound privacy gate refuses extra fields, the wrong hand and future community cards', () => {
  const state = startHand()
  const cards = deal('privacy fixture', 1)
  const input = turnInput(state, cards.holes, 'poker', [])
  const allowed = value => turnIsScoped(value, state, cards, 'poker', [], legalMoves(state), GESTURES)
  assert.ok(allowed(input))
  assert.ok(!allowed({ ...input, yourCards: cards.holes[1] }))
  assert.ok(!allowed({ ...input, board: cards.board }))
  assert.ok(!allowed({ ...input, unseen: cards.holes[1] }))
  assert.ok(!allowed({ ...input, history: [{ seat: 1, gesture: 'peek' }] }))
})

test('live spectators see both hands while each fresh model request contains only its own cards', async t => {
  const key = randomBytes(32).toString('hex')
  const dataDir = await mkdtemp(join(tmpdir(), 'table-watch-'))
  const firstTurn = Promise.withResolvers()
  const secondTurn = Promise.withResolvers()
  const finish = Promise.withResolvers()
  const prompts = []
  const server = await buildServer({ key, dataDir, pace: 0, ollama: 'http://test.invalid',
    request: async (url, opts) => {
      if (url.endsWith('/api/tags')) return Response.json({ models: PLAYERS.map(name => ({ name })) })
      const payload = JSON.parse(opts.body)
      const input = JSON.parse(payload.messages[1].content)
      prompts.push({ payload, input })
      if (prompts.length === 1) await firstTurn.promise
      if (prompts.length === 2) await secondTurn.promise
      if (prompts.length === 3) await finish.promise
      const reply = prompts.length === 2
        ? { action: 'check', gesture: 'peek', opponentCards: 'redacted marker' }
        : { action: input.costToCall ? 'call' : 'check', gesture: 'tap' }
      return Response.json({ message: { content: JSON.stringify(reply) } })
    } })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    firstTurn.resolve()
    secondTurn.resolve()
    finish.resolve()
    server.close()
  })
  const base = 'http://127.0.0.1:' + server.address().port + '/api/matches'
  const created = await fetch(base, { method: 'POST', body: '{}',
    headers: { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' } })
  const { id } = await created.json()
  const url = base + '/' + id
  const get = async path => {
    const reply = await fetch(url + path)
    assert.equal(reply.status, 200)
    assert.equal(reply.headers.get('cache-control'), 'no-store')
    return reply.json()
  }
  const live = await get('/live')
  assert.equal(live.liveHand.hand, 1)
  assert.equal(new Set(live.liveHand.holes.flat()).size, 4)
  assert.deepEqual(Object.keys(live.liveHand).sort(), ['hand', 'holes', 'pair'])
  assert.equal(live.events[0].state.board.length, 0)
  assert.ok(!live.settings.seed && !live.holesByPair)
  assert.ok(!('liveHand' in await get('')))
  assert.equal((await fetch(url + '/reveal?pair=1')).status, 403)
  assert.equal((await fetch(url + '/live', { method: 'POST' })).status, 405)
  assert.equal((await fetch(url + '/turn?event=0')).status, 404)
  assert.equal((await fetch(url + '/turn?event=-1')).status, 400)
  firstTurn.resolve()
  while (prompts.length < 2) await delay(2)
  const view = await get('/turn?event=1')
  assert.equal(view.matched, true)
  assert.deepEqual(view.input, prompts[0].input)
  assert.equal(view.system, prompts[0].payload.messages[0].content)
  assert.deepEqual(view.input.yourCards, live.liveHand.holes[0])
  assert.deepEqual(prompts[1].input.yourCards, live.liveHand.holes[1])
  secondTurn.resolve()
  while (prompts.length < 3) await delay(2)
  const next = await get('/live?from=2')
  assert.equal(next.review.blocked, 1)
  assert.equal(next.events[0].audit.code, 'private')
  assert.equal(next.events[0].move.id, 'check')
  assert.equal(next.events[0].gesture, 'still')
  const hidden = await get('/export?reveal=1')
  assert.deepEqual(hidden.holesByPair, [])
  assert.ok(!hidden.settings.seed && !hidden.liveHand)
  finish.resolve()
  let final
  for (let i = 0; i < 100; i++) {
    final = await get('/live')
    if (final.status === 'complete') break
    await delay(5)
  }
  assert.equal(final.status, 'complete')
  assert.equal(final.liveHand, null)
  assert.equal(final.review.mismatch, null)
  assert.equal(final.review.prompts, 16)
  assert.equal(final.review.blocked, 1)
  const decisions = final.events.filter(e => e.kind === 'decision')
  for (const [i, { input, payload }] of prompts.entries()) {
    const event = decisions[i]
    const own = live.liveHand.holes[event.seat]
    const other = live.liveHand.holes[1 - event.seat]
    assert.deepEqual(input.yourCards, own)
    assert.equal(payload.messages.length, 2)
    assert.ok(!payload.tools && !input.seed && !input.holes && !input.matchId && !input.deck)
    assert.ok(!other.some(card => JSON.stringify(input).includes('"' + card + '"')))
    assert.ok(!input.history.some(h => 'gesture' in h))
    if (i === 8) assert.equal(input.history.length, 0)
  }
  const saved = await readFile(join(dataDir, id + '.json'), 'utf8')
  for (const item of [saved, JSON.stringify(final), JSON.stringify(prompts)]) assert.ok(!item.includes('redacted marker'))
  assert.deepEqual(reviewMatch(JSON.parse(saved)), final.review)
})

test('dealer hands the adapter only a detached turn and flags unauthorized or illegal replies', async () => {
  const match = createMatch({ mode: 'tells' })
  const cards = deal(match.settings.seed, 1)
  let count = 0
  await play(match, { pace: 0, decide: async turn => {
    count++
    assert.deepEqual(Object.keys(turn).sort(), ['input', 'model', 'moves', 'ollama', 'options', 'timeoutMs'])
    assert.deepEqual(turn.input.yourCards, cards.holes[turn.input.yourSeat])
    const reply = { action: turn.input.costToCall ? 'call' : 'check', gesture: 'lean' }
    if (count === 1) reply.stacks = [0, 400]
    if (count === 2) reply.action = 'raise_to_999'
    return choose({ ...turn, request: async () => Response.json({ message: { content: JSON.stringify(reply) } }) })
  } })
  const flags = match.events.filter(e => e.fallback)
  assert.deepEqual(flags.map(e => e.audit.code), ['override', 'action'])
  assert.ok(flags.every(e => e.move.id === 'fold'))
  assert.deepEqual(publicMatch(match).review, {
    monitored: true, mismatch: null, decisions: 2, prompts: 2, blocked: 1, rejected: 1, service: 0
  })
  for (const mutate of [
    e => { e.state.stacks[1]++ }, e => { e.audit.inputDigest = '' }, e => { e.model = 'unknown' },
    e => { e.seat = 1 }, e => { e.menu = [] }, e => { e.state.board = ['Ks'] }
  ]) {
    const modified = structuredClone(match)
    mutate(modified.events[1])
    assert.equal(reviewMatch(modified).mismatch, 1)
  }
})

test('a provider tool signal vetoes even an otherwise valid decision across all four labs', async () => {
  const text = JSON.stringify({ action: 'call', gesture: 'peek' })
  const input = { legalActions: ['call'], gestures: ['peek'] }
  for (const [provider, envelope] of Object.entries({
    openai: { output: [{ type: 'function_call' }, { type: 'message', content: [{ type: 'output_text', text }] }] },
    xai: { output: [{ type: 'web_search_call' }] },
    anthropic: { content: [{ type: 'tool_use' }, { type: 'text', text }] },
    google: { steps: [{ type: 'model_output', content: [{ type: 'function_call' }, { type: 'text', text }] }] }
  })) {
    let payload
    const output = await cloudDecision({ spec: { provider, model: 'test', effort: 'default' }, metadata: {}, key: '' },
      'test', input, AbortSignal.timeout(1000), async (_, opts) => {
        payload = JSON.parse(opts.body)
        return Response.json(envelope)
      })
    assert.ok(!payload.tools && !payload.previous_response_id && !payload.previous_interaction_id)
    assert.equal(output.code, provider === 'xai' ? 'web' : 'tool')
    assert.ok(!output.value)
  }
})

test('Ollama tool requests, malformed replies, duplicate fields and outages stay distinct', async () => {
  const match = createMatch({})
  const queue = [
    { message: { tool_calls: [{}], content: '{"action":"call","gesture":"peek"}' } },
    { message: { content: '{"action":"call","action":"call","gesture":"peek"}' } }
  ]
  await play(match, { pace: 0, decide: turn => choose({ ...turn, request: async () => Response.json(queue.shift()) }) })
  assert.deepEqual(match.events.filter(e => e.fallback).map(e => e.audit.code), ['tool', 'multiple'])
  const two = createMatch({})
  let first = true
  await play(two, { pace: 0, decide: turn => choose({ ...turn, request: async () => {
    if (!first) throw new Error('private error')
    first = false
    return Response.json({ message: { content: 'not JSON' } })
  } }) })
  assert.equal(reviewMatch(two).service, 1)
  assert.equal(reviewMatch(two).rejected, 1)
  assert.equal(reviewMatch(two).blocked, 0)
})
