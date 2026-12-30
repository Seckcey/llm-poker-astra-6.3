import { mkdirSync, writeFileSync } from 'node:fs'
import { createMatch, play } from '../server/match.js'
import { PLAYERS } from '../server/players.js'

const [mode = 'poker', count = '1', opponent] = process.argv.slice(2)
const ollama = process.env.OLLAMA_URL ?? 'http://127.0.0.1:11434'
const players = [PLAYERS[0], opponent === 'baseline' ? PLAYERS[2] : PLAYERS[1]]
const match = createMatch({ mode, pairs: Number(count), players })
const list = await (await fetch(ollama + '/api/tags')).json()
for (const model of players) {
  if (model !== PLAYERS[2] && !list.models.some(entry => entry.name === model)) throw new Error('Pull ' + model + ' first')
}
match.settings.modelDigests = Object.fromEntries(list.models.filter(m => players.includes(m.name)).map(m => [m.name, m.digest]))
const dir = process.env.DATA_DIR ?? 'data'
mkdirSync(dir, { recursive: true })
await play(match, {
  ollama, pace: 0,
  onEvent(event) {
    if (event?.kind === 'decision') {
      console.log(event.hand, event.state.street, event.model, event.move.id, event.gesture,
        event.latency, event.fallback ?? 'accepted')
    }
  }
})
writeFileSync(dir + '/' + match.id + '.json', JSON.stringify(match), { flag: 'wx', mode: 0o600 })
console.log('Saved', match.id)
