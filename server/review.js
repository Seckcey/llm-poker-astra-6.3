import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { act, advance, legalMoves, LAST_STAND_STACK, LEVELS, HANDS_PER_LEVEL } from './dealer.js'
import { dealForHand, finished, isTournament, openingState } from './format.js'
import { GESTURES, PLAYERS, turnInput, LAST_STAND_SYSTEM } from './players.js'
import { blocked, rejected } from './guard.js'

export function promptDigest(system, input) {
  return createHash('sha256').update(JSON.stringify([system, input])).digest('hex')
}

// Re-run the recorded actions against a fresh deal. The verifier holds only the
// most recent verified state and the current hand's history per match.
function newCheck(match) {
  return {
    report: { monitored: match.settings.auditVersion === 1, mismatch: null,
      decisions: 0, prompts: 0, blocked: 0, rejected: 0, service: 0 },
    next: 0, hand: 0, history: []
  }
}

function verifyEvent(check, event, settings) {
  const { report, state } = check
  const starting = !state || state.result
  const hand = starting ? check.hand + 1 : check.hand
  const tournament = isTournament(settings)
  const pair = tournament ? undefined : Math.ceil(hand / 2)
  const seats = tournament || hand % 2 ? settings.players : [...settings.players].reverse()
  if (event.index !== check.next || event.hand !== hand || event.pair !== pair ||
      (!tournament && pair > settings.pairs) || !isDeepStrictEqual(event.seats, seats)) return false
  let expected
  if (starting) {
    if (event.kind !== 'blinds' || finished(settings, check.hand, state)) return false
    if (tournament && (settings.stack !== LAST_STAND_STACK || ![0,1].includes(settings.firstButton) ||
      settings.handsPerLevel !== HANDS_PER_LEVEL || !isDeepStrictEqual(settings.levels, LEVELS) ||
      settings.systemPrompt !== LAST_STAND_SYSTEM || !report.monitored)) return false
    check.cards = dealForHand(settings, hand)
    check.hand = hand
    check.history = []
    expected = openingState(settings, hand, state)
  } else if (state.actor === null) {
    expected = advance(state, check.cards)
    if (event.kind !== (expected.result ? 'showdown' : 'street')) return false
  } else {
    const { audit, fallback, gesture, model, move, seat } = event
    const menu = legalMoves(state)
    if (event.kind !== 'decision' || seat !== state.actor || model !== seats[seat] ||
        !GESTURES.includes(gesture) || !isDeepStrictEqual(menu.map(m => m.id), event.menu) ||
        !isDeepStrictEqual(menu.find(m => m.id === move.id), move)) return false
    const safe = menu.some(m => m.id === 'check') ? 'check' : 'fold'
    if (fallback && (move.id !== safe || gesture !== 'still')) return false
    expected = act(state, move.id)
    if (event.paid !== state.stacks[seat] - expected.stacks[seat]) return false
    if (report.monitored) {
      if (model === PLAYERS[2]) {
        if (audit?.code !== 'baseline' || fallback || !['check','call'].includes(move.id) || gesture !== 'still') return false
      } else {
        const input = turnInput(state, check.cards.holes, settings.mode, check.history)
        if (audit?.inputDigest !== promptDigest(settings.systemPrompt, input)) return false
        if (!fallback && audit.code !== 'accepted') return false
        if (fallback) {
          if (blocked.has(audit.code)) report.blocked++
          else if (rejected.has(audit.code)) report.rejected++
          else if (audit.code === 'service') report.service++
          else return false
        }
        report.prompts++
      }
    }
    report.decisions++
    check.history.push(event)
  }
  if (!isDeepStrictEqual(event.state, expected)) return false
  if (tournament && (expected.pot + expected.stacks[0] + expected.stacks[1] !== 2 * LAST_STAND_STACK ||
    expected.stacks.some(stack => !Number.isInteger(stack) || stack < 0))) return false
  check.state = expected
  check.next++
  return true
}

const checks = new WeakMap()

export function reviewMatch(match) {
  let check = checks.get(match)
  if (!check) {
    check = newCheck(match)
    checks.set(match, check)
  }
  const { report } = check
  if (report.mismatch === null) {
    try {
      while (check.next < match.events.length) {
        if (!verifyEvent(check, match.events[check.next], match.settings)) {
          report.mismatch = check.next
          break
        }
      }
      if (match.status === 'complete' && !finished(match.settings, check.hand, check.state)) {
        report.mismatch ??= check.next
      }
    } catch {
      report.mismatch = check.next
    }
  }
  return { ...report }
}

// The caller applies the same hand visibility rule as the spectator feed.
export function inspectTurn(match, index) {
  const event = match.events[index]
  if (event?.kind !== 'decision' || event.model === PLAYERS[2]) return null
  const report = reviewMatch(match)
  if (report.mismatch !== null) return null
  const { hand } = event
  let first = index
  while (first > 0 && match.events[first - 1].hand === hand) first--
  const history = match.events.slice(first, index)
  const { settings } = match
  const input = turnInput(history.at(-1).state, dealForHand(settings, hand).holes, settings.mode, history)
  const digest = promptDigest(settings.systemPrompt, input)
  return { index, input, system: settings.systemPrompt, matched: event.audit?.inputDigest === digest }
}
