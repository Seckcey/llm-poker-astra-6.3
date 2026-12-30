import { createHash } from 'node:crypto'

export const STACK = 200
export const BIG_BLIND = 2
export const LAST_STAND_STACK = 20
export const HANDS_PER_LEVEL = 5
export const LEVELS = [[1, 2], [2, 4], [3, 6], [5, 10], [10, 20], [20, 40]]

export function blindsFor(hand) {
  const level = Math.floor((hand - 1) / HANDS_PER_LEVEL)
  return [...LEVELS[Math.min(level, LEVELS.length - 1)]]
}
export const STREETS = ['Preflop', 'Flop', 'Turn', 'River']
const RANKS = '23456789TJQKA'
const DECK = [...RANKS].flatMap(rank => [...'shdc'].map(suit => rank + suit))
const CATEGORIES = ['High card', 'One pair', 'Two pair', 'Three of a kind', 'Straight',
  'Flush', 'Full house', 'Four of a kind', 'Straight flush']

// Fisher-Yates with rejection sampling. Neither the match seed nor a future card
// is part of a turn prompt or a public event.
export function deal(seed, dealNumber, button = 0) {
  const deck = [...DECK]
  let counter = 0
  for (let n = deck.length; n > 1; n--) {
    let value
    do {
      value = createHash('sha256').update(JSON.stringify([seed, dealNumber, counter++])).digest().readUInt32BE()
    } while (value >= 2 ** 32 - 2 ** 32 % n)
    const other = value % n
    ;[deck[n - 1], deck[other]] = [deck[other], deck[n - 1]]
  }
  // BB receives the first card. Burn one before each community street.
  const holes = [[deck[1], deck[3]], [deck[0], deck[2]]]
  return {
    holes: button === 0 ? holes : holes.reverse(),
    board: [deck[5], deck[6], deck[7], deck[9], deck[11]]
  }
}

function rankFive(cards) {
  const counts = new Map()
  for (const card of cards) {
    const value = RANKS.indexOf(card[0]) + 2
    counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  const values = [...counts.keys()].sort((a, b) => counts.get(b) - counts.get(a) || b - a)
  const [first, second] = values
  const flush = cards.every(card => card[1] === cards[0][1])
  const wheel = values.join() === '14,5,4,3,2'
  const straight = values.length === 5 && (first - values[4] === 4 || wheel)
  const many = counts.get(first)
  const pair = counts.get(second) === 2
  let category = 0
  if (straight && flush) category = 8
  else if (many === 4) category = 7
  else if (many === 3 && pair) category = 6
  else if (flush) category = 5
  else if (straight) category = 4
  else if (many === 3) category = 3
  else if (many === 2) category = pair ? 2 : 1

  const tie = straight ? [wheel ? 5 : first] : values
  let score = category
  for (let i = 0; i < 5; i++) score = score * 15 + (tie[i] ?? 0)
  return { score, name: CATEGORIES[category] }
}

export function bestHand(cards) {
  if (cards.length !== 7 || new Set(cards).size !== 7 || cards.some(c => !DECK.includes(c))) {
    throw new Error('Expected seven distinct cards')
  }
  let best
  for (let i = 0; i < 6; i++) {
    for (let j = i + 1; j < 7; j++) {
      const rank = rankFive(cards.filter((_, k) => k !== i && k !== j))
      if (!best || rank.score > best.score) best = rank
    }
  }
  return best
}

export function startHand(tournament) {
  if (tournament) {
    const { hand, button, startingStacks } = tournament
    if (![0,1].includes(button) || !Number.isInteger(hand) || hand < 1 || startingStacks.length !== 2 ||
      startingStacks.some(stack => !Number.isInteger(stack) || stack < 1) ||
      startingStacks[0] + startingStacks[1] !== 2 * LAST_STAND_STACK) throw new Error('Invalid tournament hand')
    const blinds = blindsFor(hand)
    const cap = Math.min(...startingStacks)
    const bets = [0, 0]
    // Return the uncontested portion of an oversized blind immediately.
    bets[button] = Math.min(cap, blinds[0])
    bets[1 - button] = Math.min(cap, blinds[1])
    const pending = cap <= blinds[0] ? [] : cap <= blinds[1] ? [button] : [button, 1 - button]
    return {
      hand, button, startingStacks: [...startingStacks], blinds, street: 'Preflop', board: [],
      stacks: startingStacks.map((stack, seat) => stack - bets[seat]), bets,
      pot: bets[0] + bets[1], minIncrement: blinds[1], actor: pending[0] ?? null, pending, result: null
    }
  }
  return {
    street: 'Preflop', board: [], stacks: [STACK - 1, STACK - BIG_BLIND],
    bets: [1, BIG_BLIND], pot: 3, minIncrement: BIG_BLIND, actor: 0,
    pending: [0, 1], result: null
  }
}

export function legalMoves(state) {
  const { actor, stacks, bets, minIncrement, pot } = state
  if (actor === null) return []
  const price = bets[1 - actor] - bets[actor]
  const high = bets[1 - actor]
  const choices = price > 0
    ? [{ action: 'call', amount: price }, { action: 'fold' }]
    : [{ action: 'check' }]
  // Heads-up play has no side pot. Only the amount both seats can cover is at risk.
  const cap = Math.min(bets[0] + stacks[0], bets[1] + stacks[1])
  if (cap > high) {
    const min = high + minIncrement
    const action = high ? 'raise' : 'bet'
    const targets = [min, high + Math.floor((pot + price) / 2), high + pot + price]
    for (const to of new Set(targets)) {
      if (to >= min && to < cap) choices.push({ action, to })
    }
    choices.push({ action: 'all-in', to: cap })
  }
  return choices.map(move => ({
    ...move, id: move.to ? move.action + '_to_' + move.to : move.action
  }))
}

// A null actor with no result is a closed betting round, never a model turn.
export function act(state, id) {
  const move = legalMoves(state).find(option => option.id === id)
  if (!move) throw new Error('Illegal action')
  const next = structuredClone(state)
  const seat = state.actor
  const other = 1 - seat
  if (move.action === 'fold') return award(next, other, 'Fold')
  const target = move.to ?? (state.bets[seat] + (move.amount ?? 0))
  const paid = target - state.bets[seat]
  next.stacks[seat] -= paid
  next.bets[seat] = target
  next.pot += paid
  next.pending.shift()
  if (target > state.bets[other]) {
    next.minIncrement = Math.max(state.minIncrement, target - state.bets[other])
    next.pending = [other]
  }
  next.actor = next.pending[0] ?? null
  return next
}

function award(state, winner, reason, ranks = null) {
  const { pot, stacks } = state
  if (winner === null) {
    stacks[0] += pot / 2
    stacks[1] += pot / 2
  } else stacks[winner] += pot
  return { ...state, pending: [], actor: null, bets: [0, 0], pot: 0,
    result: { pot, winner, reason, ranks, net: stacks.map((stack, i) => stack - (state.startingStacks?.[i] ?? STACK)) } }
}

export function advance(state, cards) {
  if (state.actor !== null || state.result) throw new Error('Round is not closed')
  const index = STREETS.indexOf(state.street)
  if (index === 3) {
    const ranks = cards.holes.map(hand => bestHand([...hand, ...state.board]))
    const delta = ranks[0].score - ranks[1].score
    const winner = delta === 0 ? null : delta > 0 ? 0 : 1
    return award(structuredClone(state), winner, 'Showdown', ranks.map(rank => rank.name))
  }
  const button = state.button ?? 0
  const pending = state.stacks.includes(0) ? [] : [1 - button, button]
  return {
    ...state, street: STREETS[index + 1], board: cards.board.slice(0, 3 + index),
    bets: [0, 0], minIncrement: state.blinds?.[1] ?? BIG_BLIND, pending, actor: pending[0] ?? null
  }
}
