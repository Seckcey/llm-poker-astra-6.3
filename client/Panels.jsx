import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, Check, ChevronRight, Download, KeyRound, LockKeyhole, Radio, X } from 'lucide-react'
import { eventLabel, getJson, models, modes } from './game'
import { Emblem } from './Table'

const titles = { benchmark: 'Benchmark', matches: 'Matches', settings: 'Table settings', log: 'Hand log' }
const formattedDate = new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
const signed = value => value === null ? '—' : (value > 0 ? '+' : '') + value.toFixed(1)
const timing = ms => ms === null ? '—' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s'

function ModeButtons({ mode, select }) {
  return <div className="segments">
    {Object.entries(modes).map(([id, name]) => <button type="button" key={id} aria-pressed={mode === id}
      onClick={() => select(id)}>{name}</button>)}
  </div>
}

function MatchList({ match, matches, initialMode, watch, open }) {
  const [mode, select] = useState(initialMode ?? match?.mode ?? 'tells')
  const list = matches.filter(m => m.mode === mode)
  return <>
    <ModeButtons mode={mode} select={select}/>
    <p>{mode === 'tells' ? 'Each player can see the other’s gestures.' : 'Only spectators see gestures.'} Each deal plays twice with seats swapped.</p>
    <div className="entries">
      {list.map(m => <button key={m.id} className={'match-row' + (m.id === match?.id ? ' selected' : '')}
        onClick={() => watch(m.id, m.status === 'running' ? 'live' : 0)}>
        <span className="entry-info">
          <small>{m.status === 'running' ? <><Radio/> Live</> : m.status === 'failed' ? 'Interrupted' : formattedDate.format(new Date(m.created))}</small>
          <strong>{m.players.map(model => models[model].name).join(' vs ')}</strong>
          <small>{m.done} / {m.pairs} pairs complete {m.id === match?.id && ' · Viewing'}</small>
        </span>
        <ChevronRight/>
      </button>)}
    </div>
    {!list.length && <p>No matches yet in this mode.</p>}
    <button className="primary" onClick={() => open('settings', mode)}>New match <ArrowRight/></button>
  </>
}

function Scores({ match }) {
  const [mode, select] = useState(match?.mode ?? 'tells')
  const [single, setSingle] = useState(false)
  const [scores, setScores] = useState([])
  const [error, setError] = useState(false)
  const path = single ? '/api/matches/' + match.id + '/benchmark' : '/api/benchmark'
  useEffect(() => {
    let cancelled = false
    getJson(path).then(result => { if (!cancelled) setScores(result) }).catch(() => setError(true))
    return () => { cancelled = true }
  }, [path, match?.done])
  const list = scores.filter(s => s.mode === mode)
  return <>
    <ModeButtons mode={mode} select={value => { select(value); setSingle(false) }}/>
    {match?.mode === mode && <label className="check-row">
      <input type="checkbox" checked={single} onChange={e => setSingle(e.target.checked)}/>Current match only
    </label>}
    {list.map(({ rows, pairs }) => <section className="score" key={rows[0].model + rows[1].model}>
      <h3>{pairs} completed {pairs === 1 ? 'pair' : 'pairs'} · {2 * pairs} hands</h3>
      {rows.map(r => <div className="stat" key={r.model}>
        <div className="scoreTitle"><Emblem model={r.model}/><strong>{models[r.model].name}</strong>
          <b className={r.bb100 > 0 ? 'positive' : ''}>{signed(r.bb100)} <small>BB/100</small></b></div>
        <dl>
          <dt>95% range</dt><dd>{r.range ? r.range.map(signed).join(' to ') : 'Insufficient data'}</dd>
          <dt>Mean decision time</dt><dd>{timing(r.latency)}</dd>
          <dt>Accepted / fallbacks</dt><dd>{r.accepted} / {r.fallbacks}</dd>
        </dl>
      </div>)}
    </section>)}
    {!list.length && <p>{error ? 'Could not load scores.' : 'No scores in this mode yet.'}</p>}
    <p>Net big blinds per 100 hands. Only completed pairs count. The approximate 95% interval uses paired results and appears after 10 pairs with variation. Decision times include fallbacks.</p>
  </>
}

function HandLog({ match, index, seek, close }) {
  const event = match.events[index]
  const current = useRef(null)
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }) }, [index])
  return <>
    <h3>Hand {event.hand} · Pair {event.pair} {event.hand % 2 ? 'A' : 'B'}</h3>
    <p>{models[event.seats[0]].name} has the button and posts 1. {models[event.seats[1]].name} posts 2.</p>
    <div className="entries">
      {match.events.filter(e => e.hand === event.hand).map(e => <button key={e.index}
        ref={e.index === index ? current : null} aria-current={e.index === index}
        className={'entry-info log-entry' + (e.index === index ? ' selected' : '')}
        onClick={() => { seek(e.index); close() }}>
        <small>{e.state.street} · Pot {e.state.result?.pot ?? e.state.pot}
          {e.kind === 'decision' && ' · ' + timing(e.latency)}</small>
        <strong>{eventLabel(e)}</strong>
        {e.fallback && <span className="error">Fallback · {e.fallback}</span>}
        {e.state.result?.reason === 'Fold' && <small>{models[e.seats[e.state.result.winner]].name} wins {e.state.result.pot}</small>}
      </button>)}
    </div>
  </>
}

function Settings({ match, initialMode, watch, running }) {
  const [mode, select] = useState(initialMode ?? match?.mode ?? 'tells')
  const [error, setError] = useState()
  const [busy, setBusy] = useState(false)
  const [includeCards, setIncludeCards] = useState(false)
  async function start(e) {
    e.preventDefault()
    const data = new FormData(e.currentTarget)
    const players = [data.get('a'), data.get('b')]
    if (players[0] === players[1]) return setError('Select two different players.')
    setBusy(true)
    setError(null)
    try {
      const result = await getJson('/api/matches', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + data.get('key').trim() },
        body: JSON.stringify({ mode, players, pairs: Number(data.get('pairs')) })
      })
      watch(result.id, 'live')
    } catch (err) {
      setBusy(false)
      setError(err.message)
    }
  }
  return <>
    {match && <section>
      <h3>{modes[match.mode]} · {match.pairs * 2} hands</h3>
      <p>Heads-up no-limit Hold’em · Play chips<br/>200 per seat · Blinds 1 / 2 · Seats swap each pair</p>
      <label className="check-row">
        <input type="checkbox" checked={includeCards} disabled={!match.done} onChange={e => setIncludeCards(e.target.checked)}/>
        Reveal completed pairs in export
      </label>
      <a className="export outline" href={'/api/matches/' + match.id + '/export' + (includeCards ? '?reveal=1' : '')}
        download><Download/>Export match JSON</a>
    </section>}
    <form onSubmit={start}>
      <h3><LockKeyhole/>New match</h3>
      <ModeButtons mode={mode} select={select}/>
      <p>{mode === 'tells' ? 'Models and spectators can see gestures.' : 'Only spectators can see gestures.'}</p>
      {['a','b'].map((id,i) => <label key={id}>Player {i + 1}
        <select name={id} defaultValue={Object.keys(models)[i]}>
          {Object.keys(models).map(model => <option value={model} key={model}>
            {models[model].id === 'bot' ? 'Baseline bot · Check / call' : model}
          </option>)}
        </select>
      </label>)}
      <label>Deal pairs<input name="pairs" type="number" min={1} max={100} required defaultValue={1}/></label>
      <label>Controller key<input name="key" type="password" autoComplete="off" required/></label>
      {error && <p role="alert" className="error">{error}</p>}
      {running ? <button type="button" className="primary" onClick={() => watch(running.id, 'live')}><Radio/>Watch live match</button> :
        <button className="primary" type="submit" disabled={busy}>{busy ? <Check/> : <KeyRound/>} {busy ? 'Starting…' : 'Start match'}</button>}
    </form>
  </>
}

export function Panel({ panel, close, ...props }) {
  const dialog = useRef(null)
  useEffect(() => {
    const node = dialog.current
    node.showModal()
    return () => node.close()
  }, [])
  return <dialog ref={dialog} aria-label={titles[panel.name]} onCancel={close}
    onClick={e => { if (e.target === dialog.current) close() }}>
    <div className="panel">
      <div className="panel-title"><h2>{titles[panel.name]}</h2><button aria-label="Close" onClick={close}><X/></button></div>
      <div className="panel-content">
        {panel.name === 'matches' && <MatchList {...props} initialMode={panel.mode}/>}
        {panel.name === 'benchmark' && <Scores match={props.match}/>}
        {panel.name === 'log' && <HandLog {...props} close={close}/>}
        {panel.name === 'settings' && <Settings {...props} initialMode={panel.mode} running={props.matches.find(m => m.status === 'running')}/>}
      </div>
    </div>
  </dialog>
}
