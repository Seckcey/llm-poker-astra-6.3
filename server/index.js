import { readFileSync } from 'node:fs'
import { buildServer } from './http.js'
import { listenForWorker } from './relay.js'
import { createCodeCheck } from './source-check.js'

const key = readFileSync(process.env.CONTROLLER_KEY_FILE ?? 'controller.key', 'utf8').trim()
if (key.length < 32) throw new Error('A controller key of at least 32 characters is required.')
const timeoutMs = Number(process.env.DECISION_TIMEOUT_MS ?? 60000)
if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 300000) throw new Error('Invalid timeout')
const bridge = process.env.POKER_INFERENCE === 'bridge'
const server = await buildServer({
  codeCheck: createCodeCheck(),
  dataDir: process.env.DATA_DIR ?? 'data', examples: 'examples', key, timeoutMs,
  bridge, request: bridge ? listenForWorker() : fetch,
  configured: {
    openai: process.env.OPENAI_API_KEY, anthropic: process.env.ANTHROPIC_API_KEY,
    xai: process.env.XAI_API_KEY, google: process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY
  },
  ollama: process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
})
const port = Number(process.env.POKER_PORT ?? 3000)
server.listen(port, process.env.LISTEN_HOST ?? '127.0.0.1', () => {
  console.log('Model Poker listening on port', port)
})
