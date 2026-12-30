import React, { useEffect, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Table } from './Table'
import { Header, Controls } from './Controls'
import { Panel } from './Panels'
import { getJson, gestures, highlight } from './game'
import './styles.css'
import './table.css'
import './panels.css'
import './tournament.css'

const params = new URLSearchParams(location.search)
const collection = '/api/matches'

function App() {
  const [matches, setMatches] = useState([])
  const [match, setMatch] = useState(null)
  const [panel, setPanel] = useState(null)
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(false)
  const [speed, setSpeed] = useState(1)
  const [reveal, setReveal] = useState(false)
  const [holeCards, setHoleCards] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const ticket = useRef(0)
  const event = match?.events[index]
  const head = (match?.events.length ?? 0) - 1
  const running = match?.status === 'running'
  const otherLive = matches.find(item => item.status === 'running' && item.id !== match?.id)

  async function watch(id, position) {
    const request = ++ticket.current
    setPanel(null)
    setError('')
    try {
      const data = await getJson(collection + '/' + id + '/live')
      if (request !== ticket.current) return
      const live = position === 'live' || (position == null && data.status === 'running')
      const first = live ? data.events.length - 1 : position ?? highlight(data.events)
      setIndex(Math.max(0, Math.min(data.events.length - 1, first)))
      setPlaying(live && data.status === 'running')
      setMatch(data)
      setReveal(live || data.format === 'last-stand')
      setHoleCards(null)
      setMatches(list => [data, ...list.filter(m => m.id !== id)].sort((a,b) => b.created.localeCompare(a.created)))
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    async function init() {
      try {
        const list = await getJson(collection)
        setMatches(list)
        const selected = list.find(m => m.id === params.get('match')) ?? list.find(m => m.status === 'running')
          ?? list.find(m => m.mode === 'tells' && m.status === 'complete') ?? list[0]
        if (selected) await watch(selected.id, /^\d+$/.test(params.get('event')) ? Number(params.get('event')) : undefined)
        else setLoading(false)
      } catch {
        setError('Table unavailable. Refresh to reconnect.')
        setLoading(false)
      }
    }
    init()
    const warmup = setTimeout(() => {
      for (const animal of ['fox', 'panther']) {
        for (const gesture of Object.keys(gestures)) {
          const image = new Image()
          image.fetchPriority = 'low'
          image.src = '/art/' + animal + '-' + gesture + '.webp'
        }
      }
    }, 1400)
    const poll = setInterval(() => getJson(collection).then(setMatches).catch(() => {}), 8000)
    return () => { clearInterval(poll); clearTimeout(warmup) }
  }, [])

  useEffect(() => {
    if (!running) return
    let cancelled = false
    let timer
    let from = match.events.length
    async function update() {
      try {
        const data = await getJson(collection + '/' + match.id + '/live?from=' + from)
        if (cancelled) return
        if (data.events.length || data.status !== 'running') {
          from += data.events.length
          setMatch(previous => previous?.id !== data.id ? previous :
            { ...data, events: [...previous.events, ...data.events] })
        } else if (data.sourceAudit) {
          setMatch(previous => previous?.id === data.id && previous.sourceAudit?.checks !== data.sourceAudit.checks
            ? { ...previous, sourceAudit: data.sourceAudit } : previous)
        }
        setError('')
        if (data.status !== 'running') return
      } catch {
        if (!cancelled) setError('Reconnecting to the table…')
      }
      if (!cancelled) timer = setTimeout(update, 700)
    }
    update()
    return () => { cancelled = true; clearTimeout(timer) }
  }, [match?.id, running])

  useEffect(() => {
    if (!playing) return
    if (index === head) {
      if (!running) setPlaying(false)
      return
    }
    const ms = running && index === head - 1 ? 30 : (event?.state.result ? 3000 : 2100) / speed
    const timer = setTimeout(() => setIndex(i => i + 1), ms)
    return () => clearTimeout(timer)
  }, [index, playing, speed, head, running])

  const liveCards = event && match.liveHand?.hand === event.hand ? match.liveHand.holes : null
  const dealKey = event?.pair ?? event?.hand
  const tournament = match?.format === 'last-stand'
  const allowCards = !!event && (!!liveCards || dealKey <= match.done)
  const visibleCards = reveal && allowCards
    ? liveCards ?? (holeCards?.dealKey === dealKey ? holeCards.cards : null) : null
  useEffect(() => {
    if (!reveal || !allowCards || liveCards) return
    let cancelled = false
    getJson(collection + '/' + match.id + '/reveal?' + (tournament ? 'hand=' : 'pair=') + dealKey)
      .then(cards => { if (!cancelled) setHoleCards({ dealKey, cards }) })
      .catch(err => { if (!cancelled) { setError(err.message); setReveal(false) } })
    return () => { cancelled = true }
  }, [match?.id, dealKey, tournament, reveal, allowCards, !!liveCards])

  useEffect(() => {
    if (event) history.replaceState(null, '', '?match=' + match.id + (playing ? '' : '&event=' + index))
  }, [playing, index, match?.id])

  function seek(i, play = false) {
    setIndex(Math.min(head, Math.max(i, 0)))
    setPlaying(play)
  }
  function toggle() {
    if (!running && index === head && !playing) seek(0, true)
    else setPlaying(!playing)
  }
  function open(name, mode, format) {
    setPanel({ name, mode, format })
    if (name !== 'log') getJson(collection).then(setMatches).catch(() => {})
  }
  function selectMode(mode) {
    const selected = matches.find(m => m.mode === mode && m.format === match?.format) ?? matches.find(m => m.mode === mode)
    if (selected) watch(selected.id)
    else open('matches', mode)
  }

  useEffect(() => {
    function key(e) {
      if (!event || panel || e.target.closest('select,input,button,a')) return
      if (e.key === ' ') toggle()
      else if (e.key === 'ArrowRight') seek(index + 1)
      else if (e.key === 'ArrowLeft') seek(index - 1)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })
  return <div className="app">
    <Header mode={match?.mode ?? 'tells'} open={open} selectMode={selectMode}/>
    {otherLive && <button className="live-invite" onClick={() => watch(otherLive.id, 'live')}>
      <span aria-hidden="true"/>Watch live
    </button>}
    {event ? <>
      <Table key={match.id} event={event} playing={playing} speed={speed} holes={visibleCards}/>
      <Controls match={match} index={index} playing={playing} speed={speed} onSpeed={setSpeed}
        seek={seek} live={() => seek(head, true)} toggle={toggle} reveal={reveal && allowCards} canReveal={allowCards}
        onReveal={() => setReveal(!reveal)} open={open}/>
    </> : <main className="waiting">{loading ? 'Dealing…' :
      <button className="primary" onClick={() => open('settings')}>New match</button>}</main>}
    {error && <div role="alert" className="toast">{error}</div>}
    {panel && <Panel panel={panel} match={match} matches={matches} index={index} open={open}
      seek={seek} watch={watch} close={() => setPanel(null)}/>}
  </div>
}

createRoot(document.getElementById('root')).render(<App/>)
