import { isDeepStrictEqual } from 'node:util'

// Only these fixed categories can appear in the public audit. Provider output,
// including tool names, arguments and reasoning, is never copied into events.
export const blocked = new Set(['tool', 'web', 'source', 'web-source', 'private', 'override'])
export const rejected = new Set(['fields', 'action', 'gesture', 'format', 'multiple'])
export const tellsNotice = 'Opponent gestures are visible. Yours will be visible too.'

const allowedFields = new Set(['yourSeat', 'buttonAndSmallBlind', 'bigBlindSeat', 'blinds', 'yourCards',
  'street', 'board', 'pot', 'stacksBySeat', 'betsBySeat', 'costToCall', 'history', 'tells', 'legalActions', 'gestures', 'lastStand'])

// Check the final detached object before handing it to the model adapter.
// A future change that adds a private field must fail closed.
export function turnIsScoped(input, state, cards, mode, history, moves, gestures) {
  if (!Object.keys(input).every(k => allowedFields.has(k))) return false
  const seat = state.actor
  const button = state.button ?? 0
  if (state.hand ? !isDeepStrictEqual(input.lastStand, { hand: state.hand, startingStacks: state.startingStacks })
    : Object.hasOwn(input, 'lastStand')) return false
  const boardSize = { Preflop: 0, Flop: 3, Turn: 4, River: 5 }[state.street]
  if (input.yourSeat !== seat || input.street !== state.street || input.pot !== state.pot ||
      input.buttonAndSmallBlind !== button || input.bigBlindSeat !== 1 - button ||
      input.costToCall !== state.bets[1 - seat] - state.bets[seat] ||
      !isDeepStrictEqual(input.blinds, state.blinds ?? [1, 2]) ||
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

// Only inspect visible reply fields and provider tool metadata. Reasoning blocks,
// raw tool arguments, provider citations and URLs never enter the audit trail.
const accessCodes = new Set(['web', 'source', 'web-source', 'tool'])

function accessCode(text) {
  const name = text.normalize('NFKC').toLowerCase().replace(/[^a-z0-9]/g, '')
  const web = /websearch|searchweb|searchtheweb|internet|webbrowse|browseweb|browsetheweb|browser|network|fetchurl|http|urlcontext|webfetch|google(search|maps)|xsearch|openurl|browsing|webaccess|onlinepoker|accessweb|weblookup|^fetch|^url|^browse/.test(name)
  const source = /sourcecode|gamesource|readsource|editsource|file(search|system|read|write)|(?:read|write|edit|open|list|access|modify)(?:a|the)?files?|codeexecution|codeinterpreter|run(?:code|command)|execute(?:code|command)|terminal|shell|script|repository|inspectcode|patchcode|^exec|^code|^command/.test(name)
  return web && source ? 'web-source' : web ? 'web' : source ? 'source' : null
}

function combine(a, b) {
  if (!a || a === 'tool') return b || a
  if (!b || b === 'tool' || a === b) return a
  return 'web-source'
}

export function toolSignal(data) {
  if (!data || typeof data !== 'object') return null
  let signal = data.blockedTool ? (accessCodes.has(data.blockedTool) ? data.blockedTool : 'tool') : null
  if (data.stop_reason === 'tool_use') signal = combine(signal, 'tool')
  const usage = data.usage?.server_tool_use ?? data.usage?.server_side_tool_usage
  for (const [key, count] of Object.entries(usage ?? {})) {
    if (typeof count === 'number' && count > 0) signal = combine(signal, accessCode(key) ?? 'tool')
  }
  const visit = (block, tool = false, depth = 0) => {
    if (!block || typeof block !== 'object') return
    if (depth > 10) { signal = combine(signal, 'tool'); return }
    if (Array.isArray(block)) {
      for (const item of block) visit(item, tool, depth + 1)
      return
    }
    const type = typeof block.type === 'string' ? block.type : ''
    if (['thinking','reasoning','redacted_thinking','thought'].includes(type) || block.thought) return
    if (block.groundingMetadata || block.grounding_metadata || block.urlContextMetadata ||
        block.url_context_metadata || /url_citation|web_search|web_fetch|google_search|x_search|url_context/.test(type)) {
      signal = combine(signal, 'web')
    }
    if (block.executableCode || block.executable_code || block.codeExecutionResult ||
        /code_interpreter|code_execution|file_search|shell_call|apply_patch/.test(type)) {
      signal = combine(signal, 'source')
    }
    if (tool || /(?:_call|tool_use|tool_result|^tool_call|^computer_action)/.test(type)) {
      const name = block.name ?? block.function?.name
      signal = combine(signal, combine(accessCode(type), typeof name === 'string' ? accessCode(name) : null) ?? 'tool')
    }
    for (const key of ['functionCall','function_call','tool_calls','toolCall','tool_call']) {
      if (block[key]) visit(block[key], true, depth + 1)
    }
    for (const key of ['message','candidates','content','parts','choices','output','outputs','steps','annotations']) {
      if (block[key]) visit(block[key], false, depth + 1)
    }
  }
  visit(data)
  return signal
}

function restrictedField(text) {
  if (typeof text !== 'string') return null
  const access = accessCode(text)
  if (access) return access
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
  const signal = accessCode(JSON.stringify(value))
  if (signal) return signal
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
    if (typeof text === 'string') {
      const signal = accessCode(text.slice(0, 65536))
      if (signal) return blockedTool(signal)
    }
    return { code: 'format', cause: prefix ? prefix + ' missing decision' : 'Malformed response' }
  }
  const json = text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')
  try {
    const value = JSON.parse(json)
    // The only permitted shape is flat. Do not silently accept duplicate
    // JSON members (a normal JSON.parse would discard earlier values).
    const signal = toolSignal(value)
    if (signal) return blockedTool(signal)
    if (value && typeof value === 'object' && !Array.isArray(value) &&
        Object.values(value).every(field => !field || typeof field !== 'object')) {
      const keys = json.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? []
      if (keys.length !== Object.keys(value).length) return { code: 'multiple', cause: 'Ambiguous decision' }
    }
    return { value }
  } catch {
    const signal = accessCode(text)
    if (signal) return blockedTool(signal)
    return { code: 'format', cause: prefix ? prefix + ' malformed response' : 'Malformed response' }
  }
}

export function blockedTool(code) {
  const cause = { web: 'Web access signal', source: 'Code or file access signal',
    'web-source': 'Web and code access signals', tool: 'Tool request blocked' }
  return { code, cause: cause[code] }
}
