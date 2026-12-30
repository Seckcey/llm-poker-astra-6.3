import { createHash } from 'node:crypto'
import { legalMoves } from './dealer.js'
import { parseCloudPlayer } from './catalog.js'
import { decisionSchema } from './cloud.js'
import { blocked, blockedTool, hasToolRequest, parseDecision, tellsNotice, violation } from './guard.js'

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
    ...(mode === 'tells' ? { tells: tellsNotice } : {}),
    legalActions: legalMoves(state).map(move => move.id), gestures: GESTURES
  }
}

export function decisionSeed(matchSeed, pair, decisionNumber) {
  return createHash('sha256').update(JSON.stringify(['policy', matchSeed, pair, decisionNumber]))
    .digest().readUInt32BE() & 0x7fffffff
}

export function validateDecision(value, options, cause = null, code = null) {
  const issue = cause ? code ?? 'service' : violation(value, options, GESTURES)
  if (issue) {
    const safe = options.find(m => m.id === 'check') ?? options.find(m => m.id === 'fold')
    return { move: safe, gesture: 'still', code: issue,
      fallback: cause ?? (blocked.has(issue) ? 'Restricted request blocked' : 'Invalid action or gesture') }
  }
  return { move: options.find(item => item.id === value.action), gesture: value.gesture, fallback: null, code: 'accepted' }
}

// Build a detached view before calling any player adapter. The match seed,
// opposing cards, undealt board and archive stay on the dealer side.
export function prepareTurn({ model, state, cards, events, settings, pair, ollama }) {
  const input = turnInput(state, cards.holes, settings.mode, events)
  const options = PLAYERS.slice(0,2).includes(model)
    ? { ...settings.options, seed: decisionSeed(settings.seed, pair, events.length) } : undefined
  return structuredClone({ model, input, options, timeoutMs: settings.timeoutMs, moves: legalMoves(state), ollama })
}

export async function choose({ model, input, moves, options, timeoutMs, ollama, request = fetch, cloud }) {
  if (model === PLAYERS[2]) {
    return { move: moves.find(m => ['call', 'check'].includes(m.id)),
      gesture: 'still', fallback: null, latency: 0 }
  }
  const signal = AbortSignal.timeout(timeoutMs)
  const start = performance.now()
  const result = parseCloudPlayer(model)
    ? await cloud(model, SYSTEM, input, signal)
    : await ollamaDecision({ model, input, options, ollama, request, signal })
  return { ...validateDecision(result.value, moves, result.cause, result.code),
    latency: Math.round(performance.now() - start) }
}

async function ollamaDecision({ model, input, options, ollama, request, signal }) {
  try {
    const response = await request(ollama + '/api/chat', {
      method: 'POST', signal, redirect: 'error', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model, stream: false,
        messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(input) }],
        format: decisionSchema(input),
        options
      })
    })
    if (!response.ok) return { cause: 'Ollama HTTP ' + response.status }
    const result = await response.json()
    if (result.blockedTool || hasToolRequest(result)) return blockedTool()
    return parseDecision(result.message?.content)
  } catch (error) {
    return { cause: signal.aborted ? 'Timeout' : error instanceof SyntaxError ? 'Malformed response' : 'Ollama unavailable' }
  }
}
