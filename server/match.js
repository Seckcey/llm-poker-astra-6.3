import { randomUUID, randomBytes } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { deal, act, advance, startHand, legalMoves, BIG_BLIND, STACK } from './dealer.js'
import { choose, GESTURES, PLAYERS, MODES, SYSTEM, validateDecision, prepareTurn } from './players.js'
import { turnIsScoped } from './guard.js'
import { promptDigest, reviewMatch } from './review.js'
import { parseCloudPlayer } from './catalog.js'
import { CLOUD_OUTPUT_LIMIT, THINKING_BUDGET } from './cloud.js'

export function createMatch({ mode = 'poker', pairs = 1, players = PLAYERS.slice(0, 2) }, timeoutMs = 60000) {
  if (!MODES.includes(mode) || !Number.isInteger(pairs) || pairs < 1 || pairs > 100 ||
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
    settings: { mode, players, pairs, stack: STACK, blinds: [1, BIG_BLIND],
      seed: randomBytes(24).toString('hex'), timeoutMs,
      lineup,
      ...(lineup.some(p => p.provider === 'ollama')
        ? { options: { temperature: 0.8, num_predict: 64, num_ctx: 2048, num_thread: 2 } } : {}),
      systemPrompt: SYSTEM, dealerVersion: 1, auditVersion: 1 },
    events: []
  }
}

export async function play(match, { ollama, pace = 1400, onEvent = () => {}, decide = choose }) {
  if (match.events.length) throw new Error('This match already has events')
  match.status = 'running'
  const { settings } = match
  for (let pair = 1; pair <= settings.pairs; pair++) {
    const cards = deal(settings.seed, pair)
    for (let side = 0; side < 2; side++) {
      const hand = 2 * pair - 1 + side
      const seats = side ? [...settings.players].reverse() : settings.players
      let state = startHand()
      const events = []
      const emit = async (kind, data = {}) => {
        const event = { index: match.events.length, hand, pair, seats, kind, state, ...data }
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
        const turn = prepareTurn({ model, state, cards, events, settings, pair, ollama })
        const menu = legalMoves(state)
        if (!turnIsScoped(turn.input, state, cards, settings.mode, events, menu, GESTURES)) {
          match.stopped = 'privacy'
          match.status = 'failed'
          throw new Error('Model input failed privacy check')
        }
        const inputDigest = promptDigest(SYSTEM, turn.input)
        const answer = model === PLAYERS[2] ? await choose(turn) : await decide(turn)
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
    }
  }
  match.status = 'complete'
  match.finished = new Date().toISOString()
  await onEvent()
  return match
}

export function completedPairs(match) {
  return match.events.filter(event => event.state.result && event.hand % 2 === 0).length
}

export function summary(match) {
  const { id, status, created, settings, events } = match
  const { players, pairs, mode } = settings
  return { id, status, created, players, pairs, mode, done: completedPairs(match), length: events.length }
}

export function revealPair(match, pair) {
  if (!Number.isInteger(pair) || pair < 1 || pair > completedPairs(match)) return null
  return deal(match.settings.seed, pair).holes
}

// Reuse the two visible sets of hole cards across spectators polling this hand.
const spectatorHands = new WeakMap()

export function liveHand(match) {
  const latest = match.events.at(-1)
  if (match.status !== 'running' || !latest || reviewMatch(match).mismatch !== null) return null
  if (spectatorHands.get(match)?.hand !== latest.hand) {
    spectatorHands.set(match, { hand: latest.hand, pair: latest.pair, holes: deal(match.settings.seed, latest.pair).holes })
  }
  return spectatorHands.get(match)
}

export function publicMatch(match, { reveal = false, from = 0, live = false } = {}) {
  const { seed, ...settings } = match.settings
  const visible = { ...summary(match), settings, finished: match.finished, events: match.events.slice(from),
    review: reviewMatch(match), stopped: match.stopped }
  if (live) visible.liveHand = liveHand(match)
  if (reveal) {
    visible.holesByPair = Array.from({ length: visible.done }, (_, i) => revealPair(match, i + 1))
    if (match.status === 'complete') settings.seed = seed
  }
  return visible
}
