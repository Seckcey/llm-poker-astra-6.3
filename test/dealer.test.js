import { test } from 'node:test'
import assert from 'node:assert/strict'
import { act, advance, bestHand, deal, legalMoves, startHand } from '../server/dealer.js'

const moves = state => legalMoves(state).map(option => option.id)
const sample = deal('test', 1)
const rank = hand => bestHand(hand.split(' '))

test('seeded shuffle repeats only for the same pair and has no duplicate cards', () => {
  assert.deepEqual(deal('test', 1), sample)
  assert.notDeepEqual(deal('test', 2), sample)
  for (let pair = 0; pair < 500; pair++) {
    const { holes, board } = deal('deck', pair)
    assert.equal(new Set([...holes.flat(), ...board]).size, 9)
  }
})

test('button acts first before the flop, BB gets option and acts first after flop', () => {
  const start = startHand()
  assert.equal(start.actor, 0)
  assert.deepEqual(start.stacks, [199, 198])
  assert.deepEqual(start.bets, [1, 2])
  assert.throws(() => act(start, 'check'))
  assert.throws(() => act(start, 'raise_to_3'))
  const limp = act(start, 'call')
  assert.equal(limp.actor, 1)
  assert.equal(limp.pot, 4)
  assert.deepEqual(moves(limp), ['check', 'raise_to_4', 'raise_to_6', 'all-in_to_200'])
  assert.throws(() => advance(limp, sample))
  const closed = act(limp, 'check')
  assert.equal(closed.actor, null)
  const flop = advance(closed, sample)
  assert.equal(flop.actor, 1)
  assert.equal(flop.board.length, 3)
  assert.deepEqual(moves(flop), ['check', 'bet_to_2', 'bet_to_4', 'all-in_to_198'])
  assert.equal(act(flop, 'check').actor, 0)
  assert.deepEqual(start.stacks, [199,198])
})

test('minimum re-raise uses last full increment, raise reopens action', () => {
  let state = act(startHand(), 'raise_to_6')
  assert.equal(state.minIncrement, 4)
  assert.ok(moves(state).includes('raise_to_10'))
  assert.throws(() => act(state, 'raise_to_9'))
  state = act(state, 'raise_to_18')
  assert.equal(state.minIncrement, 12)
  assert.equal(state.actor, 0)
  state = act(state, 'raise_to_30')
  assert.equal(state.pot, 48)
  state = act(state, 'call')
  assert.equal(state.actor, null)
  assert.equal(state.pot, 60)
  const flop = advance(state, sample)
  assert.equal(flop.minIncrement, 2)
  const checked = act(flop, 'check')
  assert.equal(act(checked, 'bet_to_2').actor, 1)
})

test('short all-in is legal and the only response is call or fold', () => {
  const state = { ...startHand(), bets: [100,175], stacks: [100,25], pot: 275, minIncrement: 75 }
  assert.deepEqual(moves(state), ['call', 'fold', 'all-in_to_200'])
  const shoved = act(state, 'all-in_to_200')
  assert.deepEqual(moves(shoved), ['call','fold'])
  assert.equal(shoved.minIncrement, 75)
  const folded = act(shoved, 'fold')
  assert.deepEqual(folded.result.net, [175,-175])
  assert.deepEqual(folded.stacks, [375,25])
})

test('a called shove automatically runs out all streets then splits a board royal', () => {
  const cards = { board: ['Ad','Kd','Qd','Jd','Td'], holes: [['3h','7d'],['4h','4s']] }
  let state = act(act(startHand(), 'all-in_to_200'), 'call')
  assert.equal(state.pot, 400)
  for (const count of [3,4,5]) {
    state = advance(state, cards)
    assert.equal(state.board.length, count)
    assert.deepEqual(moves(state), [])
  }
  state = advance(state, cards)
  assert.equal(state.result.winner, null)
  assert.deepEqual(state.result.net, [0,0])
  assert.deepEqual(state.stacks, [200,200])
  assert.throws(() => advance(state, cards))
})

test('fold closes immediately and returns the uncalled portion to the winner', () => {
  const state = act(startHand(), 'fold')
  assert.deepEqual(state.stacks, [199, 201])
  assert.equal(state.result.winner, 1)
  assert.deepEqual(state.board, [])
  assert.throws(() => act(state, 'call'))
})

test('best five of seven ranks all categories and breaks ties correctly', () => {
  const ordered = [
    'As Kc 8d 6c 4h 3d 2s','Ah Ac 7h 3h 4c 6s 8d','Ah Ac 7h 7s 2h 3d 4h',
    'Ah Ac Ad 9s 7s 4s 3c','Ah 2c 3d 4s 5h Qd Kc','6h 5s 4c 3s 2d Ah Ac',
    'Ah 4h 6h 8h Jh As 2c','5h 5c 5d 8h 8c 8s Kh','5h 5s 5c 5d 9c Ac Kc','Th Jh Qh Kh Ah 2s 3h'
  ].map(rank)
  for (let i = 1; i < ordered.length; i++) assert.ok(ordered[i].score > ordered[i - 1].score)
  assert.equal(ordered[7].name, 'Full house')
  assert.ok(rank('As Ad Ks Kd Qh 3d 2s').score > rank('As Ad Ks Kd Jh 3d 2s').score)
  assert.ok(rank('As Ad Ac Ah Qh 3d 2s').score > rank('As Ad Ac Ah Jh 3d 2s').score)
  assert.throws(() => rank('As As Ac Ah Jh 3d 2s'))
})

test('1,000 deterministic action paths always conserve 400 chips and terminate', () => {
  for (let i = 0; i < 1000; i++) {
    let state = startHand()
    let step = 0
    let seed = i + 1
    while (!state.result) {
      assert.ok(step++ < 225)
      if (state.actor === null) state = advance(state, sample)
      else {
        const options = moves(state)
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
        state = act(state, options[seed % options.length])
      }
      assert.equal(state.pot + state.stacks[0] + state.stacks[1], 400)
      assert.ok(state.stacks.every(n => Number.isInteger(n) && n >= 0))
    }
    assert.equal(state.result.net[0] + state.result.net[1], 0)
  }
})
