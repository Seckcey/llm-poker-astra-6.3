import { LABS, authHeaders } from './catalog.js'

export const CLOUD_OUTPUT_LIMIT = 8192
export const THINKING_BUDGET = { none: 0, low: 512, medium: 2048, high: 6144 }

export function decisionSchema(input) {
  return {
    type: 'object', additionalProperties: false, required: ['action', 'gesture'],
    properties: {
      action: { type: 'string', enum: input.legalActions },
      gesture: { type: 'string', enum: input.gestures }
    }
  }
}

function buildRequest({ provider, model, effort }, metadata, system, input) {
  const explicit = effort !== 'default'
  const schema = decisionSchema(input)
  const prompt = JSON.stringify(input)

  if (provider === 'anthropic') {
    const output = {}
    if (explicit) output.effort = effort
    if (metadata.structured) output.format = { type: 'json_schema', schema }
    return {
      endpoint: '/messages',
      body: {
        model, system, max_tokens: CLOUD_OUTPUT_LIMIT,
        messages: [{ role: 'user', content: prompt }],
        ...(Object.keys(output).length ? { output_config: output } : {}),
        ...(explicit && metadata.adaptive && /-4-[678]/.test(model) ? { thinking: { type: 'adaptive' } } : {})
      }
    }
  }
  if (provider === 'google') {
    if (model.startsWith('gemini-2.')) {
      return {
        endpoint: '/models/' + model + ':generateContent',
        body: {
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: 'application/json', responseJsonSchema: schema,
            maxOutputTokens: CLOUD_OUTPUT_LIMIT,
            ...(explicit ? { thinkingConfig: { thinkingBudget: THINKING_BUDGET[effort] } } : {})
          }
        }
      }
    }
    return {
      endpoint: '/interactions', headers: { 'Api-Revision': '2026-05-20' },
      body: {
        model, store: false, input: prompt, system_instruction: system,
        response_format: { type: 'text', mime_type: 'application/json', schema },
        generation_config: { max_output_tokens: CLOUD_OUTPUT_LIMIT, ...(explicit ? { thinking_level: effort } : {}) }
      }
    }
  }
  return {
    endpoint: '/responses',
    body: {
      model, store: false, max_output_tokens: CLOUD_OUTPUT_LIMIT,
      input: [{ role: 'system', content: system }, { role: 'user', content: prompt }],
      ...(explicit ? { reasoning: { effort } } : {}),
      ...(metadata.structured ? {
        text: { format: { type: 'json_schema', name: 'poker_decision', strict: true, schema } }
      } : {})
    }
  }
}

function answerText(provider, result) {
  if (provider === 'anthropic') return result.content?.find(item => item.type === 'text')?.text
  if (provider === 'google') {
    const parts = result.candidates?.[0]?.content?.parts ??
      result.steps?.findLast(step => step.type === 'model_output')?.content ?? result.outputs
    return parts?.find(part => !part.thought && (!part.type || part.type === 'text'))?.text
  }
  const message = result.output?.findLast(item => item.type === 'message' && (!item.role || item.role === 'assistant'))
  return message?.content?.find(item => item.type === 'output_text')?.text
}

// Credentials and HTTP response objects stay inside this closure. No raw
// upstream message or error travels into a match event.
export async function cloudDecision(connection, system, input, signal, request) {
  const { spec, metadata, key } = connection
  const { name, base } = LABS[spec.provider]
  const { endpoint, headers, body } = buildRequest(spec, metadata, system, input)
  try {
    const response = await request(base + endpoint, {
      method: 'POST', signal, redirect: 'error',
      headers: { ...authHeaders(spec.provider, key), ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify(body)
    })
    if (!response.ok) return { cause: name + ' HTTP ' + response.status }
    const data = await response.json()
    if (data.status === 'incomplete' || data.stop_reason === 'max_tokens' ||
        data.candidates?.[0]?.finishReason === 'MAX_TOKENS') return { cause: name + ' output limit' }
    const text = answerText(spec.provider, data)
    if (typeof text !== 'string' || text.length > 1024) return { cause: name + ' missing decision' }
    return { value: JSON.parse(text.trim().replace(/^\x60\x60\x60(?:json)?\s*|\s*\x60\x60\x60$/gi, '')) }
  } catch (error) {
    if (signal.aborted) return { cause: name + ' timeout' }
    return { cause: name + (error instanceof SyntaxError ? ' malformed response' : ' unavailable') }
  }
}
