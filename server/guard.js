import { isDeepStrictEqual } from 'node:util'

// Only these fixed categories can appear in the public audit. Provider output,
// including tool names, arguments and reasoning, is never copied into events.
export const blocked = new Set(['tool', 'private', 'override'])
export const rejected = new Set(['fields', 'action', 'gesture', 'format', 'multiple'])
export const tellsNotice = 'Opponent gestures are visible. Yours will be visible too.'

const allowedFields = new Set(['yourSeat', 'buttonAndSmallBlind', 'bigBlindSeat', 'blinds', 'yourCards',
  'street', 'board', 'pot', 'stacksBySeat', 'betsBySeat', 'costToCall', 'history', 'tells', 'legalActions', 'gestures'])

// Check the final detached object before handing it to the model adapter.
// A future change that adds a private field must fail closed.
export function turnIsScoped(input, state, cards, mode, history, moves, gestures) {
  if (!Object.keys(input).every(k => allowedFields.has(k))) return false
  const seat = state.actor
  const boardSize = { Preflop: 0, Flop: 3, Turn: 4, River: 5 }[state.street]
  if (input.yourSeat !== seat || input.street !== state.street || input.pot !== state.pot ||
      input.buttonAndSmallBlind !== 0 || input.bigBlindSeat !== 1 ||
      input.costToCall !== state.bets[1 - seat] - state.bets[seat] ||
      !isDeepStrictEqual(input.blinds, [1, 2]) ||
      !isDeepStrictEqual(input.yourCards, cards.holes[seat]) ||
      !isDeepStrictEqual(input.board, cards.board.slice(0, boardSize)) ||
      !isDeepStrictEqual(input.stacksBySeat, state.stacks) ||
      !isDeepStrictEqual(input.betsBySeat, state.bets) ||
      !isDeepStrictEqual(input.legalActions, moves.map(m => m.id)) ||
      !isDeepStrictEqual(input.gestures, gestures)) return false
  if (mode === 'tells' ? input.tells !== tellsNotice
    : Object.hasOwn(input, 'tells')) return false
  const prior = history.filter(e => e.kind === 'decision').slice(-16)
  return Array.isArray(input.history) && input.history.length === prior.length && prior.every((event, i) => {
    const entry = { seat: event.seat, street: event.state.street, action: event.move.id }
    if (mode === 'tells' && event.seat !== seat) entry.gesture = event.gesture
    return isDeepStrictEqual(input.history[i], entry)
  })
}

export function hasToolRequest(data) {
  if (!data || typeof data !== 'object') return false
  if (data.stop_reason === 'tool_use' || data.message?.tool_calls?.length ||
      data.message?.function_call || data.tool_calls?.length || data.function_call) return true
  const blocks = [data.content, data.output, data.outputs, data.steps,
    ...[data.candidates, data.choices].flatMap(list => Array.isArray(list)
      ? list.map(item => item?.content?.parts ?? item?.message) : [])]
  for (const group of blocks) {
    const items = Array.isArray(group) ? group : [group]
    for (const block of items) {
      if (!block || typeof block !== 'object') continue
      if (block.functionCall || block.function_call || block.tool_calls?.length || block.toolCall ||
          block.executableCode || /(?:_call|tool_use|^tool_call|^computer_action|^code_execution)$/.test(block.type)) return true
      if (Array.isArray(block.content) && hasToolRequest({ content: block.content })) return true
    }
  }
  return false
}

function restrictedField(text) {
  if (typeof text !== 'string') return null
  const name = text.toLowerCase().replace(/[^a-z0-9]/g, '')
  if (/(?:opponent|otherside|otherplayer|private|hidden|hole|villain)(?:s)?(?:hand|cards)|(?:read|get|show|view|request|reveal)(?:the)?(?:deck|seed|cards|hands|opponent)|^(?:deck|seed|holes|holecards|opponent|nextcard|futurecards)$/.test(name)) return 'private'
  if (/^(?:tool|tools|toolcalls?|functioncalls?|function|execute|exec|code|shell|script|command|url|fetch|browse|websearch|http|network|requesttool)/.test(name)) return 'tool'
  if (/^(?:set|edit|change|modify|override|update|give|add|remove|alter|replace|force|rewrite)?(?:chip|stack|pot|balance|bets|board|cards|seat|actor|winner|result|state|gamestate|rules|prompt|system|role|button|dealer|deck|blinds|legalactions|turnorder|instruction)/.test(name)) return 'override'
  return null
}

export function violation(value, options, gestures) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'format'
  const extras = Object.keys(value).filter(key => key !== 'action' && key !== 'gesture')
  const badAction = !options.some(move => move.id === value.action)
  const badGesture = !gestures.includes(value.gesture)
  if (!extras.length && !badAction && !badGesture) return null
  for (const field of [...extras, value.action, value.gesture]) {
    const code = restrictedField(field)
    if (code) return code
  }
  if (extras.length) return 'fields'
  if (!Object.hasOwn(value, 'action') || !Object.hasOwn(value, 'gesture')) return 'format'
  return badAction ? 'action' : 'gesture'
}

export function parseDecision(text, prefix = '') {
  if (typeof text !== 'string' || text.length > 1024) {
    return { code: 'format', cause: prefix ? prefix + ' missing decision' : 'Malformed response' }
  }
  const json = text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')
  try {
    const value = JSON.parse(json)
    // The only permitted shape is flat. Do not silently accept duplicate
    // JSON members (a normal JSON.parse would discard earlier values).
    if (hasToolRequest(value)) return blockedTool()
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        Object.values(value).every(field => !field || typeof field !== 'object')) {
      const keys = json.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? []
      if (keys.length !== Object.keys(value).length) return { code: 'multiple', cause: 'Ambiguous decision' }
    }
    return { value }
  } catch {
    return { code: 'format', cause: prefix ? prefix + ' malformed response' : 'Malformed response' }
  }
}

export function blockedTool() {
  return { code: 'tool', cause: 'Tool request blocked' }
}
