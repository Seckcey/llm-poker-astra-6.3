import assert from 'node:assert/strict'
import { test } from 'node:test'
import { readdirSync, readFileSync } from 'node:fs'
import { createMatch, play, publicMatch, revealPair } from '../server/match.js'
import { turnInput, choose, validateDecision, PLAYERS, prepareTurn } from '../server/players.js'
import { deal, startHand, legalMoves, act } from '../server/dealer.js'
import { benchmark, interval } from '../server/benchmark.js'

const safe = async ({ moves }) => ({ move: moves[0], gesture: 'lean', latency: 50 })

test('turn privacy and gesture visibility across modes', () => {
  const state = act(startHand(), 'call')
  const events = [{ kind: 'decision', seat: 0, state, gesture: 'peek', move: { id: 'call' } }]
  const holes = [['Ad','Ah'],['Ks','Kc']]
  for (const mode of ['poker','tells']) {
    const input = turnInput(state, holes, mode, events)
    assert.deepEqual(input.yourCards, holes[1])
    assert.equal(JSON.stringify(input).includes('Ad'), false)
    assert.equal(input.history[0].gesture, mode === 'tells' ? 'peek' : undefined)
    assert.deepEqual(input.board, [])
    assert.deepEqual(input.legalActions, legalMoves(state).map(m => m.id))
  }
})

test('invalid decisions fold or check, record errors, never retain raw model text', async () => {
  const state = startHand()
  const options = legalMoves(state)
  assert.equal(validateDecision({ action: 'raise_to_3', gesture: 'tap' }, options).move.id, 'fold')
  assert.ok(validateDecision({ action: 'call', gesture: 'fake' }, options).fallback)
  assert.equal(validateDecision(null, legalMoves(act(state, 'call'))).move.id, 'check')
  const settings = createMatch({}, 20).settings
  for (const [cause,request] of [
    ['Malformed response', async () => Response.json({message:{content:'broken'}})],
    ['Invalid action or gesture', async () => Response.json({message:{content:'{}'}})],
    ['Ollama HTTP 500', async () => new Response('', {status:500})],
    ['Ollama unavailable', async () => { throw new Error('Offline') }],
    ['Timeout', async (_, { signal }) => {
      await new Promise(resolve => setTimeout(resolve, 40))
      signal.throwIfAborted()
    }]
  ]) {
    const turn = prepareTurn({ model:PLAYERS[0], state, cards:deal('a',1), events:[], settings, pair:1 })
    const answer = await choose({ ...turn, request })
    assert.equal(answer.fallback, cause)
    assert.equal(answer.move.id, 'fold')
    assert.equal(answer.gesture, 'still')
    assert.ok(!JSON.stringify(answer).includes('broken'))
  }
})

test('baseline check/calls without requesting Ollama', async () => {
  const model = PLAYERS[2]
  const first = await choose({model, moves:legalMoves(startHand())})
  assert.equal(first.move.id, 'call')
  assert.equal((await choose({model, moves:legalMoves(act(startHand(), 'call'))})).move.id, 'check')
})

test('pairs swap seats, reset stacks, lock reveal and score only completed pairs', async () => {
  const match = createMatch({mode:'tells', pairs:2})
  await play(match, {pace:0, decide:safe, onEvent(e) {
    if (!e) return
    const exported = publicMatch(match, {reveal:true})
    assert.ok(!('seed' in exported.settings))
    assert.ok(!('holesByPair' in publicMatch(match)))
    assert.equal(exported.holesByPair.length, exported.done)
    if (e.hand % 2) {
      assert.equal(revealPair(match, e.pair), null)
      assert.equal(benchmark([match])[0].pairs, e.pair - 1)
    }
  }})
  assert.deepEqual(publicMatch(match,{reveal:true}).settings.seed,match.settings.seed)
  for (const side of [0,1]) {
    const [a,b] = match.events.filter(e => e.pair === side + 1 && e.kind === 'blinds')
    assert.deepEqual(a.seats, [...b.seats].reverse())
    assert.deepEqual(a.state, b.state)
    const [one,two] = match.events.filter(e => e.pair === side + 1 && e.kind === 'showdown')
    assert.deepEqual(one.state, two.state)
  }
  const [{ rows, pairs }] = benchmark([match])
  assert.equal(pairs, 2)
  assert.equal(rows[0].accepted, 16)
  assert.equal(rows[0].latency, 50)
  assert.equal(rows[0].bb100, 0)
  assert.equal(rows[0].range, null)
})

test('net BB/100 is paired by model and isolated by mode and opponent', async () => {
  const one = createMatch({mode:'tells'})
  const two = createMatch({})
  const three = createMatch({players: [PLAYERS[0], PLAYERS[2]]})
  for (const m of [one,two,three]) {
    await play(m,{pace:0, decide: async args => args.model === PLAYERS[0]
      ? {move:{id:'illegal'}, gesture:'peek', latency:15}
      : {move:{id:'raise_to_4'},gesture:'lean',latency:10}})
  }
  const groups = benchmark([one,two,three])
  assert.equal(groups.length, 3)
  const qwen = groups[0].rows.find(r => r.model === PLAYERS[0])
  assert.equal(qwen.fallbacks, 2)
  assert.equal(qwen.bb100, -75)
  assert.equal(groups[0].rows.find(r => r.model !== PLAYERS[0]).bb100, 75)
  assert.equal(interval([1,2],1.5),null)
  const [low,high] = interval([1,2,3,4,5,6,7,8,9,10],5.5)
  assert.ok(low < 5.5 && high > 5.5)
})

test('saved model sessions replay exactly from seed and recorded legal moves', async () => {
  for (const file of readdirSync('examples').filter(name => name.endsWith('.json'))) {
    const saved = JSON.parse(readFileSync('examples/' + file))
    const replay = { ...saved, events: [] }
    const decisions = saved.events.filter(e => e.kind === 'decision')
    await play(replay, {pace:0, decide: async () => decisions.shift()})
    assert.deepEqual(replay.events, saved.events)
    assert.equal(decisions.length,0)
  }
})
