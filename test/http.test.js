import assert from 'node:assert/strict'
import { test } from 'node:test'
import { randomBytes } from 'node:crypto'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { once } from 'node:events'
import { buildServer } from '../server/http.js'
import { PLAYERS } from '../server/players.js'

test('server rejects unauthorized starts, locks cards until both legs, archives valid pairs', async t => {
  const key = randomBytes(32).toString('hex')
  const dir = await mkdtemp(join(tmpdir(), 'poker-test-'))
  let release
  const wait = new Promise(resolve => { release = resolve })
  let decisions = 0
  async function request(url, options) {
    if (url.endsWith('/api/tags')) return Response.json({ models: PLAYERS.map(name => ({ name })) })
    if (++decisions === 2) await wait
    const body = JSON.parse(options.body)
    const input = JSON.parse(body.messages[1].content)
    assert.deepEqual(input.legalActions,body.format.properties.action.enum)
    return Response.json({ message: { content: JSON.stringify({ action:'fold', gesture:'lean' }) } })
  }
  async function launch() {
    const server = await buildServer({ key, dataDir:dir, ollama:'http://mock', pace:0, request })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    t.after(() => server.close())
    return 'http://127.0.0.1:' + server.address().port
  }
  const base = await launch()
  const url = base + '/api/matches'
  const start = (secret, settings = {}) => fetch(url, {
    method: 'POST',
    headers: { authorization:'Bearer ' + secret, 'content-type':'application/json' },
    body: JSON.stringify(settings)
  })
  assert.equal((await start('wrong')).status,401)
  assert.equal((await start(key,{ pairs:-10 })).status,400)
  assert.equal((await start(key,{ players:['fake','fake'] })).status,400)
  const created = await start(key)
  assert.equal(created.status,201)
  const { id } = await created.json()
  assert.equal((await start(key)).status,409)
  const path = url + '/' + id
  assert.equal((await fetch(path + '/reveal?pair=1')).status,403)
  const interim = await (await fetch(path + '/export?reveal=1')).json()
  assert.equal(interim.done,0)
  assert.deepEqual(interim.holesByPair,[])
  assert.ok(!('seed' in interim.settings))
  assert.equal((await fetch(base + '/controller.key')).status,404)
  assert.equal((await fetch(base + '/server/index.js')).status,404)
  assert.equal((await fetch(path,{method:'DELETE'})).status,405)
  release()
  for (let i = 0; i < 80 && (await (await fetch(path)).json()).status !== 'complete'; i++) await delay(5)
  const final = await (await fetch(path + '/export')).json()
  assert.equal(final.done,1)
  assert.ok(!('holesByPair' in final))
  assert.ok(!('seed' in final.settings))
  const cards = await (await fetch(path + '/reveal?pair=1')).json()
  assert.equal(cards.flat().length,4)
  assert.equal((await fetch(path + '/reveal?pair=2')).status,403)
  const exported = await (await fetch(path + '/export?reveal=1')).json()
  assert.ok(exported.settings.seed)
  assert.deepEqual(exported.holesByPair,[cards])
  const again = await launch()
  const saved = await (await fetch(again + '/api/matches/' + id + '?from=2')).json()
  assert.deepEqual(saved.events,final.events.slice(2))
  assert.ok(!JSON.stringify(saved).includes(key))
})
