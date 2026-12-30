import { completedPairs } from './match.js'
import { BIG_BLIND } from './dealer.js'
import { isTournament } from './format.js'

// Two-sided 95% t interval across paired-deal means. Rounded-up critical
// values beyond 30 df are deliberately conservative. Never treat legs as IID.
const T = [0, 12.707, 4.303, 3.183, 2.777, 2.571, 2.447, 2.365, 2.307, 2.263,
  2.229, 2.201, 2.179, 2.161, 2.145, 2.132, 2.120, 2.110, 2.101, 2.094, 2.087,
  2.080, 2.074, 2.069, 2.064, 2.060, 2.056, 2.052, 2.049, 2.046, 2.043]

export function interval(sample, mean) {
  const n = sample.length
  if (n < 10) return null
  const ss = sample.reduce((sum, x) => sum + (x - mean) ** 2, 0)
  if (ss === 0) return null
  const margin = T[Math.min(30, n - 1)] * Math.sqrt(ss / ((n - 1) * n))
  return [mean - margin, mean + margin]
}

export function benchmark(matches) {
  const groups = new Map()
  for (const match of matches) {
    if (isTournament(match.settings) || match.stopped) continue
    const { mode, players } = match.settings
    const models = [...players].sort()
    const key = [mode, ...models].join('/')
    const group = groups.get(key) ?? {
      mode, pairs: 0, rows: models.map(model => ({
        model, sample: [], accepted: 0, fallbacks: 0, milliseconds: 0
      }))
    }
    groups.set(key, group)
    const count = completedPairs(match)
    group.pairs += count
    const events = match.events.filter(e => e.pair <= count)
    const results = events.filter(e => e.state.result)
    for (const row of group.rows) {
      for (const event of events) {
        if (event.kind !== 'decision' || event.model !== row.model) continue
        if (event.fallback) row.fallbacks++
        else row.accepted++
        row.milliseconds += event.latency
      }
      const net = e => e.state.result.net[e.seats.indexOf(row.model)]
      for (let i = 0; i < results.length; i += 2) {
        row.sample.push((net(results[i]) + net(results[i + 1])) * 100 / (2 * BIG_BLIND))
      }
    }
  }
  return [...groups.values()].map(({ mode, pairs, rows }) => ({
    mode, pairs, rows: rows.map(({ model, sample, accepted, fallbacks, milliseconds }) => {
      const bb100 = pairs ? sample.reduce((x, y) => x + y, 0) / pairs : null
      return { model, accepted, fallbacks, bb100, range: interval(sample, bb100),
        latency: accepted + fallbacks ? Math.round(milliseconds / (accepted + fallbacks)) : null }
    })
  }))
}

// A knockout is one observation. Its changing blinds and dependent hands
// cannot contribute to the paired-deal BB/100 estimate.
export function standings(matches) {
  const groups = new Map()
  for (const match of matches) {
    if (!isTournament(match.settings) || match.status === 'failed') continue
    const { mode, players } = match.settings
    const models = [...players].sort()
    const key = [mode, ...models].join('/')
    const group = groups.get(key) ?? {
      mode, matches: 0, hands: 0, rows: models.map(model => ({
        model, wins: 0, accepted: 0, fallbacks: 0, milliseconds: 0
      }))
    }
    groups.set(key, group)
    for (const event of match.events) {
      if (event.state.result) group.hands++
      if (event.kind !== 'decision') continue
      const row = group.rows.find(item => item.model === event.model)
      row[event.fallback ? 'fallbacks' : 'accepted']++
      row.milliseconds += event.latency
    }
    if (match.status === 'complete') {
      const winner = players[match.events.at(-1).state.result.winner]
      group.rows.find(row => row.model === winner).wins++
      group.matches++
    }
  }
  return [...groups.values()].map(({ mode, matches, hands, rows }) => ({
    mode, matches, hands, rows: rows.map(({ model, wins, accepted, fallbacks, milliseconds }) => ({
      model, wins, accepted, fallbacks, latency: accepted + fallbacks ? Math.round(milliseconds / (accepted + fallbacks)) : null
    }))
  }))
}
