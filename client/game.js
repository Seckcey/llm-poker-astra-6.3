export const localModels = {
  'qwen2.5:1.5b': { name: 'Qwen 2.5', id: 'qwen', character: 'fox' },
  'llama3.2:1b': { name: 'Llama 3.2', id: 'llama', character: 'panther' },
  'baseline:check-call': { name: 'Baseline', id: 'bot' }
}
export const labs = {
  openai: { name: 'OpenAI', mark: 'O' },
  anthropic: { name: 'Anthropic', mark: 'A' },
  xai: { name: 'xAI · Grok', mark: 'X' },
  google: { name: 'Google · Gemini', mark: 'G' }
}
export const effortNames = {
  default: 'Provider default', none: 'None', minimal: 'Minimal', low: 'Low',
  medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max'
}

export function playerInfo(player) {
  if (Object.hasOwn(localModels, player)) return { ...localModels[player], label: localModels[player].name }
  const [id, model, effort] = player.split(':')
  const short = model.replace(/-20\d\d-?\d\d-?\d\d$/, '').replace(/-preview$/, '')
    .replace(/^claude-/, '').replace(/^(opus|sonnet|haiku|fable)-(\d)-(\d)/, '$1 $2.$3')
    .replace(/^gpt-/, 'GPT ').replaceAll('-', ' ').replace(/\b[a-z]/g, s => s.toUpperCase())
  const level = effort === 'default' ? 'Default' : effortNames[effort]
  return { id, name: short, model, level, label: short + ' · ' + level, full: model + ' · ' + effortNames[effort] }
}

export function characterFor(player, opponent, index) {
  if (localModels[player]?.character) return localModels[player].character
  if (localModels[opponent]?.character) return localModels[opponent].character === 'fox' ? 'panther' : 'fox'
  return index === 0 ? 'fox' : 'panther'
}
export const gestures = {
  still: 'Holds still', tap: 'Taps the felt', peek: 'Looks at cards',
  count: 'Counts chips', lean: 'Leans back'
}
export const modes = { poker: 'Poker', tells: 'Poker + Tells' }

export function actionLabel(event) {
  const { action, to, amount } = event.move
  if (action === 'all-in' && event.state.stacks[event.seat] > 0) return 'Covers ' + to
  return {
    bet: 'Bet ' + to, raise: 'Raise ' + to, 'all-in': 'All-in ' + to,
    call: 'Call ' + amount, check: 'Check', fold: 'Fold'
  }[action]
}

export function playerStatus(event, seat) {
  const { state, kind, move } = event
  if (state.result) {
    if (state.hand && state.stacks.includes(0)) return state.stacks[seat] ? 'Winner' : 'Out'
    if (state.result.winner === null) return 'Split'
    if (state.result.winner === seat) return 'Won ' + state.result.pot
    return state.result.reason === 'Fold' ? 'Fold' : 'Lost'
  }
  if (state.actor === seat) return 'To act'
  if (seat === event.seat) return move.action === 'call' && state.stacks[seat] === 0 ? 'All-in' : actionLabel(event)
  if (!state.stacks[seat]) return 'All-in'
  if (kind === 'blinds') return 'Blind ' + state.bets[seat]
  if (state.stacks.includes(0) && state.actor === null) return 'Covered'
  if (state.bets[seat]) return 'In ' + state.bets[seat]
  return 'Waiting'
}

export function eventLabel(event) {
  const { state, seats, model, kind, gesture } = event
  if (kind === 'blinds') return 'Blinds posted · ' + (state.button === 1 ? [...state.bets].reverse() : state.bets).join(' / ')
  if (kind === 'street') return state.street
  if (kind === 'showdown') {
    const { winner, ranks, pot } = state.result
    return winner === null ? 'Split pot · ' + ranks[0] : playerInfo(seats[winner]).label + ' won ' + pot + ' · ' + ranks[winner]
  }
  return playerInfo(model).label + ' · ' + actionLabel(event) + ' · ' + gestures[gesture]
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
