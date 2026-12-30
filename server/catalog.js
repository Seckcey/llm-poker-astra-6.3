// Only first-party inference endpoints are allowed. Client requests carry a lab ID,
// never an API base URL or an upstream continuation URL.
export const LABS = {
  openai: { name: 'OpenAI', base: 'https://api.openai.com/v1' },
  anthropic: { name: 'Anthropic', base: 'https://api.anthropic.com/v1' },
  xai: { name: 'xAI', base: 'https://api.grok.com/v1' },
  google: { name: 'Google', base: 'https://generativelanguage.googleapis.com/v1beta' }
}

export const EFFORTS = ['default', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
const standard = ['low', 'medium', 'high']
const extended = [...standard, 'xhigh']
const full = [...extended, 'max']
const idPattern = /^[a-z0-9][a-z0-9._-]{0,119}$/i

export function parseCloudPlayer(player) {
  if (typeof player !== 'string') return null
  const parts = player.split(':')
  const [provider, model, effort] = parts
  if (parts.length !== 3 || !Object.hasOwn(LABS, provider) || !idPattern.test(model) ||
      !EFFORTS.includes(effort)) return null
  return { provider, model, effort }
}

export function authHeaders(provider, key) {
  if (provider === 'anthropic') return { 'x-api-key': key, 'anthropic-version': '2026-10-21' }
  if (provider === 'google') return { 'x-goog-api-key': key }
  return { Authorization: 'Bearer ' + key }
}

export class LabError extends Error {
  constructor(status, message) {
    super(message)
    this.status = status
  }
}

function openaiEfforts(id) {
  if (/^gpt-6(?:\.\d+)?-astra|^gpt-6\.[12]-sol/.test(id)) return full
  if (/^gpt-6(?:\.\d+)?-(?:sol|luna|terra)|^gpt-5\.6/.test(id)) return ['none', ...full]
  if (/^gpt-5\.[245]-pro/.test(id)) return ['medium', 'high', 'xhigh']
  if (/^gpt-5-pro|^o3-pro/.test(id)) return ['high']
  if (/^gpt-5\.[2345]/.test(id)) return ['none', ...extended]
  if (/^gpt-5\.1/.test(id)) return ['none', ...standard]
  if (/^gpt-5(?:$|-(?:mini|nano|20))/.test(id)) return ['minimal', ...standard]
  if (/^o[134]/.test(id)) return standard
  return []
}

function supportedEfforts(provider, id, record) {
  const caps = record.capabilities ?? {}
  if (provider === 'anthropic' && caps.effort) {
    return caps.effort.supported === false ? [] : full.filter(e => caps.effort[e]?.supported === true)
  }
  if (Array.isArray(caps.reasoning_effort)) return caps.reasoning_effort
  if (provider === 'openai') return openaiEfforts(id)
  if (provider === 'anthropic') {
    if (/^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:[5-9](?:-|$)|4-[789])/.test(id)) return full
    if (/-4-6/.test(id) || id.includes('mythos-preview')) return [...standard, 'max']
    if (/opus-4-5/.test(id)) return standard
  }
  if (provider === 'xai') {
    if (/^grok-4\.[67]/.test(id)) return extended
    if (/^grok-4\.5|^grok-4\.20-multi-agent/.test(id)) return standard
    if (/^grok-4\.3/.test(id)) return ['none', 'low', 'medium']
    if (/^grok-3-mini/.test(id)) return ['low', 'high']
  }
  if (provider === 'google' && record.thinking !== false) {
    if (/^gemini-helium/.test(id)) return ['minimal', ...extended]
    if (/^gemini-4-(?:neon|hydrogen)/.test(id)) return extended
    if (/^gemini-3-pro/.test(id)) return ['low', 'high']
    if (/^gemini-3(?:\.[156])?-flash/.test(id)) return ['minimal', ...standard]
    if (/^gemini-2\.5-flash/.test(id)) return ['none', ...standard]
    if (/^gemini-(?:3\.1-pro|3\.8-flash|4-carbon|2\.5-pro)/.test(id)) return standard
  }
  return []
}

function playable(provider, id, model) {
  if (!idPattern.test(id) || model.lifecycle === 'retired' || model.shutdown_date && Date.parse(model.shutdown_date) <= Date.now()) return false
  if (/image|imagine|audio|realtime|tts|video|embedding|whisper|search|moderation|transcri|live-|robotics|banana|computer-use|deep-research|chat-latest|instruct|vision-preview|reconstruct|music|speech|agentic-search/.test(id)) return false
  if (provider === 'openai') return /^(gpt-(?:4o|4\.1|[5-9])|o[134])/.test(id)
  if (provider === 'anthropic') return id.startsWith('claude-')
  if (provider === 'xai') return id.startsWith('grok-') && !id.includes('multi-agent')
  return id.startsWith('gemini-') && (!model.supportedGenerationMethods?.length ||
    model.supportedGenerationMethods.some(method => ['generateContent', 'createInteraction', 'interactions'].includes(method)))
}

export function normalizeCatalog(provider, records) {
  const items = new Map()
  for (const record of records) {
    const id = provider === 'google' ? record?.name?.replace(/^models\//, '') : record?.id
    if (typeof id !== 'string' || !playable(provider, id, record)) continue
    const levels = supportedEfforts(provider, id, record)
    items.set(id, {
      id, efforts: EFFORTS.filter(e => e === 'default' || levels.includes(e)),
      structured: record.capabilities?.structured_outputs?.supported !== false,
      adaptive: record.capabilities?.thinking?.types?.adaptive?.supported === true
    })
  }
  return [...items.values()]
}

export async function listModels(provider, key, request) {
  const { base, name } = LABS[provider]
  let next = ''
  const records = []
  const signal = AbortSignal.timeout(15000)
  try {
    for (let page = 0; page < 20; page++) {
      const url = new URL(base + '/models')
      if (provider === 'google') url.searchParams.set('pageSize', '100')
      if (provider === 'anthropic') url.searchParams.set('limit', '100')
      if (next) {
        const param = { google: 'pageToken', anthropic: 'after_id' }[provider] ?? 'after'
        url.searchParams.set(param, next)
      }
      const response = await request(url.href, { signal, redirect: 'error', headers: authHeaders(provider, key) })
      if (!response.ok) {
        const error = [400,401,403].includes(response.status) ? 'Check the key and model-list permissions.'
          : response.status === 429 ? 'The model list is rate limited. Try again shortly.' : 'Try refreshing later.'
        throw new LabError(422, name + ' could not list models (HTTP ' + response.status + '). ' + error)
      }
      const data = await response.json()
      const batch = provider === 'google' ? data.models : data.data
      if (!Array.isArray(batch)) throw new Error()
      records.push(...batch)
      const cursor = provider === 'google' ? data.nextPageToken : data.has_more && data.last_id
      if (!cursor) break
      if (cursor === next || typeof cursor !== 'string' || page === 19) throw new Error()
      next = cursor
    }
    const models = normalizeCatalog(provider, records)
    if (!models.length) throw new LabError(422, name + ' returned no compatible text models for this key.')
    return models
  } catch (error) {
    if (error instanceof LabError) throw error
    throw new LabError(502, name + ' model list unavailable. Try refreshing.')
  }
}
