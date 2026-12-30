import { randomUUID, randomBytes, randomInt } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { deal, act, advance, legalMoves, BIG_BLIND, STACK, LAST_STAND_STACK, LEVELS, HANDS_PER_LEVEL } from './dealer.js'
import { dealForHand, finished, isTournament, openingState } from './format.js'
import { choose, GESTURES, PLAYERS, MODES, SYSTEM, LAST_STAND_SYSTEM, validateDecision, prepareTurn } from './players.js'
import { turnIsScoped } from './guard.js'
import { promptDigest, reviewMatch } from './review.js'
import { parseCloudPlayer } from './catalog.js'
import { CLOUD_OUTPUT_LIMIT, THINKING_BUDGET } from './cloud.js'

export function createMatch({ mode = 'poker', format = 'paired', pairs = 1, players = PLAYERS.slice(0, 2) }, timeoutMs = 60000) {
  const tournament = format === 'last-stand'
  if (!['paired','last-stand'].includes(format) || !MODES.includes(mode) ||
      !Number.isInteger(pairs) || pairs < 1 || pairs > 100 ||
      !Array.isArray(players) || players.length !== 2 || players[0] === players[1] ||
      !players.every(player => PLAYERS.includes(player) || parseCloudPlayer(player))) throw new Error('Invalid settings')
  const lineup = players.map(player => {
    const spec = parseCloudPlayer(player)
    if (!spec) return { provider: player === PLAYERS[2] ? 'baseline' : 'ollama', model: player }
    if (spec.provider === 'google' && spec.model.startsWith('gemini-2.')) {
      spec.thinkingBudget = THINKING_BUDGET[spec.effort]
    }
    return { ...spec, maxOutputTokens: CLOUD_OUTPUT_LIMIT }
  })
  return {
    id: randomUUID(), created: new Date().toISOString(), status: 'running',
    settings: { mode, players, format, blinds: [1, BIG_BLIND],
      ...(tournament ? { stack: LAST_STAND_STACK, firstButton: randomInt(2),
        levels: structuredClone(LEVELS), handsPerLevel: HANDS_PER_LEVEL } : { pairs, stack: STACK }),
      seed: randomBytes(24).toString('hex'), timeoutMs,
      lineup,
      ...(lineup.some(p => p.provider === 'ollama')
        ? { options: { temperature: 0.8, num_predict: 64, num_ctx: 2048, num_thread: 2 } } : {}),
      systemPrompt: tournament ? LAST_STAND_SYSTEM : SYSTEM, dealerVersion: 2, auditVersion: 1 },
    events: []
  }
}

export async function play(match, { ollama, pace = 1400, onEvent = () => {}, decide = choose, checkSource }) {
  if (match.events.length) throw new Error('This match already has events')
  match.status = 'running'
  const { settings } = match
  const tournament = isTournament(settings)
  let prior
  for (let hand = 1; ; hand++) {
    const dealNumber = tournament ? hand : Math.ceil(hand / 2)
    const dealLabel = tournament ? {} : { pair: dealNumber }
    const cards = dealForHand(settings, hand)
    const seats = tournament || hand % 2 ? settings.players : [...settings.players].reverse()
    let state = openingState(settings, hand, prior)
    const events = []
    const emit = async (kind, data = {}) => {
      checkSource?.()
      const event = { index: match.events.length, hand, ...dealLabel, seats, kind, state, ...data }
      events.push(event)
      match.events.push(event)
      if (reviewMatch(match).mismatch !== null) {
        match.status = 'failed'
        throw new Error('Dealer verification failed')
      }
      await onEvent(event)
      if (pace) await delay(pace)
    }
    await emit('blinds')
    while (!state.result) {
      if (state.actor === null) {
        state = advance(state, cards)
        await emit(state.result ? 'showdown' : 'street')
        continue
      }
      const seat = state.actor
      const model = seats[seat]
      const turn = prepareTurn({ model, state, cards, events, settings, pair: dealNumber, ollama })
      const menu = legalMoves(state)
      if (!turnIsScoped(turn.input, state, cards, settings.mode, events, menu, GESTURES)) {
        match.stopped = 'privacy'
        match.status = 'failed'
        throw new Error('Model input failed privacy check')
      }
      const inputDigest = promptDigest(settings.systemPrompt, turn.input)
      checkSource?.()
      const answer = model === PLAYERS[2] ? await choose(turn) : await decide(turn)
      checkSource?.()
      const { code, ...decision } = validateDecision({ action: answer.move?.id, gesture: answer.gesture },
        menu, answer.fallback, answer.code)
      const audit = model === PLAYERS[2] ? { code: 'baseline' } : { code, inputDigest }
      const before = state.stacks[seat]
      state = act(state, decision.move.id)
      await emit('decision', {
        seat, model, menu: menu.map(item => item.id), ...decision,
        ...(settings.auditVersion === 1 ? { audit } : {}),
        latency: answer.latency, paid: before - state.stacks[seat]
      })
    }
    if (finished(settings, hand, state)) break
    prior = state
  }
  checkSource?.()
  match.status = 'complete'
  if (reviewMatch(match).mismatch !== null) {
    match.status = 'failed'
    throw new Error('Final result failed verification')
  }
  match.finished = new Date().toISOString()
  await onEvent()
  return match
}

export function completedPairs(match) {
  if (isTournament(match.settings)) return 0
  return match.events.filter(event => event.state.result && event.hand % 2 === 0).length
}

function completedHands(match) {
  const last = match.events.at(-1)
  return last ? last.hand - (last.state.result ? 0 : 1) : 0
}

export function summary(match) {
  const { id, status, created, settings, events } = match
  const { players, pairs, mode } = settings
  const common = { id, status, created, players, mode, length: events.length, format: settings.format ?? 'paired' }
  if (isTournament(settings)) {
    const last = events.at(-1)
    const winner = status === 'complete' ? last?.state.result?.winner : null
    return { ...common, hands: last?.hand ?? 0, done: completedHands(match), winner }
  }
  return { ...common, pairs, done: completedPairs(match) }
}

export function revealPair(match, pair) {
  if (!Number.isInteger(pair) || pair < 1 || pair > completedPairs(match)) return null
  return deal(match.settings.seed, pair).holes
}

export function revealHand(match, hand) {
  if (!isTournament(match.settings) || !Number.isInteger(hand) || hand < 1 || hand > completedHands(match)) return null
  return dealForHand(match.settings, hand).holes
}

// Reuse the two visible sets of hole cards across spectators polling this hand.
const spectatorHands = new WeakMap()

export function liveHand(match) {
  const latest = match.events.at(-1)
  if (match.status !== 'running' || !latest || reviewMatch(match).mismatch !== null) return null
  if (spectatorHands.get(match)?.hand !== latest.hand) {
    spectatorHands.set(match, { hand: latest.hand, pair: latest.pair, holes: dealForHand(match.settings, latest.hand).holes })
  }
  return spectatorHands.get(match)
}

export function publicMatch(match, { reveal = false, from = 0, live = false } = {}) {
  const { seed, ...settings } = match.settings
  const visible = { ...summary(match), settings, finished: match.finished, events: match.events.slice(from),
    review: reviewMatch(match), stopped: match.stopped, sourceAudit: match.sourceAudit }
  if (live) visible.liveHand = liveHand(match)
  if (reveal) {
    if (isTournament(match.settings)) {
      visible.holesByHand = Array.from({ length: visible.done }, (_, i) => revealHand(match, i + 1))
    } else {
      visible.holesByPair = Array.from({ length: visible.done }, (_, i) => revealPair(match, i + 1))
    }
    if (match.status === 'complete') settings.seed = seed
  }
  return visible
}
