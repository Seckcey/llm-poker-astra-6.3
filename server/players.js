import { createHash } from 'node:crypto'
import { legalMoves } from './dealer.js'
import { parseCloudPlayer } from './catalog.js'
import { decisionSchema } from './cloud.js'

export const PLAYERS = ['qwen2.5:1.5b', 'llama3.2:1b', 'baseline:check-call']
export const GESTURES = ['peek', 'tap', 'count', 'lean', 'still']
export const MODES = ['poker', 'tells']
export const SYSTEM = [
  'You play heads-up no-limit Texas Hold’em for chips. Maximize expected chip profit.',
  'Read your two private cards and the board. T means ten, s h d c are the four suits.',
  'Choose one legal action ID. A to amount is your total bet this street, not extra chips.',
  'Independently choose a physical gesture: peek at cards, tap felt, count chips, lean back, or stay still.',
  'Return JSON with only action and gesture.'
].join(' ')

export function turnInput(state, holes, mode, events) {
  const { actor, street, board, pot, bets, stacks } = state
  const history = events.filter(e => e.kind === 'decision').slice(-16).map(e => ({
    seat: e.seat, street: e.state.street, action: e.move.id,
    ...(mode === 'tells' && e.seat !== actor ? { gesture: e.gesture } : {})
  }))
  return {
    yourSeat: actor, buttonAndSmallBlind: 0, bigBlindSeat: 1, blinds: [1, 2],
    yourCards: holes[actor], street, board, pot, stacksBySeat: stacks,
    betsBySeat: bets, costToCall: bets[1 - actor] - bets[actor], history,
    ...(mode === 'tells' ? { tells: 'Opponent gestures are visible. Yours will be visible too.' } : {}),
    legalActions: legalMoves(state).map(move => move.id), gestures: GESTURES
  }
}

export function decisionSeed(matchSeed, pair, decisionNumber) {
  return createHash('sha256').update(JSON.stringify(['policy', matchSeed, pair, decisionNumber]))
    .digest().readUInt32BE() & 0x7fffffff
}

export function validateDecision(value, options, cause = null) {
  const move = options.find(item => item.id === value?.action)
  if (!cause && (!value || typeof value !== 'object' || Object.keys(value).length !== 2 ||
    !move || !GESTURES.includes(value.gesture))) cause = 'Invalid action or gesture'
  if (cause) {
    const safe = options.find(m => m.id === 'check') ?? options.find(m => m.id === 'fold')
    return { move: safe, gesture: 'still', fallback: cause }
  }
  return { move, gesture: value.gesture, fallback: null }
}

export async function choose({ model, state, cards, events, settings, pair, ollama, request = fetch, cloud }) {
  const options = legalMoves(state)
  if (model === PLAYERS[2]) {
    return { move: options.find(m => ['call', 'check'].includes(m.id)),
      gesture: 'still', fallback: null, latency: 0 }
  }
  const input = turnInput(state, cards.holes, settings.mode, events)
  const signal = AbortSignal.timeout(settings.timeoutMs)
  const start = performance.now()
  if (parseCloudPlayer(model)) {
    const result = await cloud(model, SYSTEM, input, signal)
    return { ...validateDecision(result.value, options, result.cause), latency: Math.round(performance.now() - start) }
  }
  let value
  let cause
  try {
    const response = await request(ollama + '/api/chat', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(input) }],
        format: decisionSchema(input),
        options: { ...settings.options, seed: decisionSeed(settings.seed, pair, events.length) }
      })
    })
    if (!response.ok) cause = 'Ollama HTTP ' + response.status
    else {
      const result = await response.json()
      value = JSON.parse(result.message?.content)
    }
  } catch (error) {
    cause = signal.aborted ? 'Timeout' : error instanceof SyntaxError ? 'Malformed response' : 'Ollama unavailable'
  }
  return { ...validateDecision(value, options, cause), latency: Math.round(performance.now() - start) }
}
