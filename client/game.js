export const models = {
  'qwen2.5:1.5b': { name: 'Qwen 2.5', id: 'qwen', character: 'fox' },
  'llama3.2:1b': { name: 'Llama 3.2', id: 'llama', character: 'panther' },
  'baseline:check-call': { name: 'Baseline', id: 'bot' }
}
export const gestures = {
  still: 'Holds still', tap: 'Taps the felt', peek: 'Looks at cards',
  count: 'Counts chips', lean: 'Leans back'
}
export const modes = { poker: 'Poker', tells: 'Poker + Tells' }

export function actionLabel(event) {
  const { action, to, amount } = event.move
  return {
    bet: 'Bet ' + to, raise: 'Raise ' + to, 'all-in': 'All-in ' + to,
    call: 'Call ' + amount, check: 'Check', fold: 'Fold'
  }[action]
}

export function playerStatus(event, seat) {
  const { state, kind, move } = event
  if (state.result) {
    if (state.result.winner === null) return 'Split'
    if (state.result.winner === seat) return 'Won ' + state.result.pot
    return state.result.reason === 'Fold' ? 'Fold' : 'Lost'
  }
  if (state.actor === seat) return 'To act'
  if (seat === event.seat) return move.action === 'call' && state.stacks[seat] === 0 ? 'All-in' : actionLabel(event)
  if (kind === 'blinds') return 'Blind 2'
  if (!state.stacks[seat]) return 'All-in'
  if (state.bets[seat]) return 'In ' + state.bets[seat]
  return 'Waiting'
}

export function eventLabel(event) {
  const { state, seats, model, kind, gesture } = event
  if (kind === 'blinds') return 'Blinds posted · 1 / 2'
  if (kind === 'street') return state.street
  if (kind === 'showdown') {
    const { winner, ranks, pot } = state.result
    return winner === null ? 'Split pot · ' + ranks[0] : models[seats[winner]].name + ' won ' + pot + ' · ' + ranks[winner]
  }
  return models[model].name + ' · ' + actionLabel(event) + ' · ' + gestures[gesture]
}

export function highlight(events) {
  const flops = events.filter(e => e.kind === 'decision' && !e.fallback && e.state.board.length === 3)
  const bet = flops.filter(e => e.move.action === 'bet' && ['tap', 'count'].includes(e.gesture))
    .sort((a, b) => b.paid - a.paid)[0]
    ?? flops.find(e => e.move.to && ['tap', 'count'].includes(e.gesture))
    ?? flops.find(e => e.paid > 0 && e.gesture !== 'still') ?? flops[0]
  return bet?.index ?? 0
}

export async function getJson(url, options) {
  const response = await fetch(url, options)
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || 'Could not load the table.')
  return data
}
