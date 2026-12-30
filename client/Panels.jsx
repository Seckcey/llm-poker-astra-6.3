import React, { useEffect, useRef, useState } from 'react'
import { ArrowRight, ChevronRight, Radio, X } from 'lucide-react'
import { eventLabel, getJson, playerInfo, modes } from './game'
import { Settings } from './Settings'
import { Emblem } from './Table'
import { FairPlay, ruling } from './FairPlay'
import { FormatButtons } from './Format'

const titles = { benchmark: 'Benchmark', matches: 'Matches', settings: 'Table settings', log: 'Hand log', review: 'Fair play' }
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
  const [format, setFormat] = useState(match?.format ?? 'paired')
  const tournament = format === 'last-stand'
  const list = matches.filter(m => m.mode === mode && m.format === format)
  return <>
    <FormatButtons format={format} select={setFormat}/>
    <ModeButtons mode={mode} select={select}/>
    <p>{mode === 'tells' ? 'Each player can see the other’s gestures.' : 'Only spectators see gestures.'} {tournament
      ? 'Each player starts with 20 chips. The first to 40 wins.' : 'Each deal plays twice with seats swapped.'}</p>
    <div className="entries">
      {list.map(m => <button key={m.id} className={'match-row' + (m.id === match?.id ? ' selected' : '')}
        onClick={() => watch(m.id, m.status === 'running' ? 'live' : 0)}>
        <span className="entry-info">
          <small>{m.status === 'running' ? <><Radio/> Live</> : m.status === 'failed' ? 'Interrupted' : formattedDate.format(new Date(m.created))}</small>
          <strong>{m.players.map(model => playerInfo(model).label).join(' vs ')}</strong>
          <small>{tournament ? m.hands + (m.hands === 1 ? ' hand' : ' hands') :
            m.done + ' / ' + m.pairs + ' pairs complete'}{m.id === match?.id && ' · Viewing'}</small>
          {tournament && m.winner != null && <small className="positive">{playerInfo(m.players[m.winner]).label} won all 40</small>}
        </span>
        <ChevronRight/>
      </button>)}
    </div>
    {!list.length && <p>No matches yet in this mode.</p>}
    <button className="primary" onClick={() => open('settings', mode, format)}>New match <ArrowRight/></button>
  </>
}

function Scores({ match }) {
  const [mode, select] = useState(match?.mode ?? 'tells')
  const [format, setFormat] = useState(match?.format ?? 'paired')
  const tournament = format === 'last-stand'
  const [single, setSingle] = useState(false)
  const [scores, setScores] = useState([])
  const [error, setError] = useState(false)
  const path = (single ? '/api/matches/' + match.id : '/api') + (tournament ? '/standings' : '/benchmark')
  useEffect(() => {
    let cancelled = false
    setError(false)
    getJson(path).then(result => { if (!cancelled) setScores(result) }).catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [path, match?.done, match?.status])
  const list = scores.filter(s => s.mode === mode && ('matches' in s) === tournament)
  return <>
    <FormatButtons format={format} select={value => { setFormat(value); setSingle(false) }}/>
    <ModeButtons mode={mode} select={value => { select(value); setSingle(false) }}/>
    {match?.mode === mode && match.format === format && <label className="check-row">
      <input type="checkbox" checked={single} onChange={e => setSingle(e.target.checked)}/>Current match only
    </label>}
    {list.map(({ rows, pairs, matches, hands }) => <section className="score" key={rows[0].model + rows[1].model}>
      {tournament ? <h3>{matches} completed {matches === 1 ? 'match' : 'matches'} · {hands} {hands === 1 ? 'hand' : 'hands'}</h3>
        : <h3>{pairs} completed {pairs === 1 ? 'pair' : 'pairs'} · {2 * pairs} hands</h3>}
      {rows.map(r => <div className="stat" key={r.model}>
        <div className="scoreTitle"><Emblem model={r.model}/><strong title={playerInfo(r.model).full}>{playerInfo(r.model).label}</strong>
          {tournament ? <b className={r.wins ? 'positive' : ''}>{r.wins} <small>{r.wins === 1 ? 'win' : 'wins'}</small></b> :
            <b className={r.bb100 > 0 ? 'positive' : ''}>{signed(r.bb100)} <small>BB/100</small></b>}</div>
        <dl>
          {tournament ? <><dt>Match win rate</dt><dd>{matches ? (100 * r.wins / matches).toFixed(1) + '%' : '—'}</dd></> :
            <><dt>95% range</dt><dd>{r.range ? r.range.map(signed).join(' to ') : 'Insufficient data'}</dd></>}
          <dt>Mean decision time</dt><dd>{timing(r.latency)}</dd>
          <dt>Accepted / fallbacks</dt><dd>{r.accepted} / {r.fallbacks}</dd>
        </dl>
      </div>)}
    </section>)}
    {!list.length && <p>{error ? 'Could not load scores.' : 'No scores in this mode yet.'}</p>}
    {tournament ? <p>Last Stand counts a win when one player holds all 40 chips. Live decisions count toward timing and fallbacks.</p> :
      <p>Net big blinds per 100 hands. Only completed pairs count. The approximate 95% interval uses paired results and appears after 10 pairs with variation. Decision times include fallbacks.</p>}
  </>
}

function HandLog({ match, index, seek, close }) {
  const event = match.events[index]
  const opening = match.events.find(item => item.hand === event.hand)
  const button = opening.state.button ?? 0
  const tournament = match.format === 'last-stand'
  const current = useRef(null)
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest' }) }, [index])
  return <>
    <h3>Hand {event.hand} · {tournament ? 'Last Stand' : 'Pair ' + event.pair + (event.hand % 2 ? ' A' : ' B')}</h3>
    <p>{playerInfo(event.seats[button]).label} has the button and posts {opening.state.bets[button]}. {playerInfo(event.seats[1 - button]).label} posts {opening.state.bets[1 - button]}.</p>
    {tournament && <p>Opening stacks · {opening.state.startingStacks.join(' vs ')} &nbsp; Blinds · {opening.state.blinds.join(' / ')}</p>}
    <div className="entries">
      {match.events.filter(e => e.hand === event.hand).map(e => <button key={e.index}
        ref={e.index === index ? current : null} aria-current={e.index === index}
        className={'entry-info log-entry' + (e.index === index ? ' selected' : '')}
        onClick={() => { seek(e.index); close() }}>
        <small>{e.state.street} · Pot {e.state.result?.pot ?? e.state.pot}
          {e.kind === 'decision' && ' · ' + timing(e.latency)}</small>
        <strong>{eventLabel(e)}</strong>
        {e.fallback && <span className="error">Fallback · {e.audit && e.audit.code !== 'service' ? ruling(e) : e.fallback}</span>}
        {e.state.result?.reason === 'Fold' && <small>{playerInfo(e.seats[e.state.result.winner]).label} wins {e.state.result.pot}</small>}
        {tournament && e.state.result && <small className="positive">Stacks · {e.state.stacks.join(' / ')}{e.state.stacks.includes(0) && ' · Match over'}</small>}
      </button>)}
    </div>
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
        {panel.name === 'review' && <FairPlay {...props} close={close}/>}
        {panel.name === 'settings' && <Settings {...props} ModeButtons={ModeButtons} initialMode={panel.mode} initialFormat={panel.format} running={props.matches.find(m => m.status === 'running')}/>}
      </div>
    </div>
  </dialog>
}
