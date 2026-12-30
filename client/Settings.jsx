import React, { useRef, useState } from 'react'
import { Check, Download, KeyRound, LockKeyhole, RefreshCw, Radio, ShieldCheck, Unplug, X } from 'lucide-react'
import { characterFor, effortNames, getJson, labs, localModels, modes, playerInfo } from './game'
import './settings.css'
import { FormatButtons, TournamentRules } from './Format'

const local = Object.keys(localModels)
const sources = {
  ...labs, ollama: { name: 'Ollama · external' }, baseline: { name: 'Baseline bot' }
}
const tabs = { match: 'New match', keys: 'API keys', export: 'Export' }

function available(catalog, provider) {
  if (provider === 'baseline') return [{ id: local[2], label: 'Check / call' }]
  if (provider === 'ollama') return local.slice(0,2).map(id => ({ id }))
  return catalog[provider]?.models ?? []
}

function resolveSeat(catalog, seat) {
  const options = available(catalog, seat.provider)
  const model = options.find(option => option.id === seat.model) ?? (labs[seat.provider] ? null : options[0])
  const levels = model?.efforts ?? []
  const level = levels.includes(seat.effort) ? seat.effort : 'default'
  const id = !model ? '' : labs[seat.provider] ? [seat.provider, model.id, level].join(':') : model.id
  return { ...seat, options, model: model?.id ?? '', levels, effort: level, id }
}

function Seat({ index, seat, character, change, connect, unlocked }) {
  const { provider, options, model, levels, effort } = seat
  const title = 'Player ' + (index + 1)
  const cloud = !!labs[provider]
  return <fieldset className="seat-settings" aria-label={title}>
    <div className="seat-title">
      <img src={'/art/' + character + '-still.webp'} alt=""/>
      <strong>{title}</strong>
      <select aria-label={title + ' lab'} value={provider}
        onChange={e => change({ provider: e.target.value, model: '', effort: 'default' })}>
        {Object.entries(sources).map(([id, source]) => <option key={id} value={id}>{source.name}</option>)}
      </select>
    </div>
    {options.length ? <>
      <label>Model
        <select aria-label={title + ' model'} value={model} onChange={e => change({ provider, model: e.target.value, effort: 'default' })}>
          {!model && <option value="">Select a model</option>}
          {options.map(item => <option key={item.id} value={item.id}>{item.label ?? item.id}</option>)}
        </select>
      </label>
      {cloud && model && <label>Effort
        <select aria-label={title + ' effort'} disabled={levels.length < 2} value={effort}
          onChange={e => change({ provider, model, effort: e.target.value })}>
          {levels.map(level => <option key={level} value={level}>{effortNames[level]}</option>)}
        </select>
      </label>}
      {cloud && levels.length === 1 && <small>Only the provider default is available for this model.</small>}
      {model.startsWith('gemini-2.5-') && effort !== 'default' &&
        <small>Thinking budget · {({ none: 0, low: 512, medium: 2048, high: 6144 })[effort]} tokens</small>}
    </> : <button type="button" className="link-button" onClick={() => connect(provider)}>
      <KeyRound/>{unlocked ? 'Manage ' + labs[provider].name + ' key' : 'Unlock to connect a key'}
    </button>}
  </fieldset>
}

function KeyRow({ id, info, open, expand, change, busy, unlocked }) {
  const [remove, setRemove] = useState(false)
  const connected = info?.connected
  const status = !unlocked ? 'Locked' : info?.error ? 'Check connection' : connected ?
    info.models.length + (info.models.length === 1 ? ' model' : ' models') : 'No key saved'
  function submit(e) {
    e.preventDefault()
    const input = e.currentTarget.elements.secret
    const secret = input.value.trim()
    input.value = ''
    change(id, 'PUT', { key: secret, replace: !!connected })
  }
  return <section className={'key-row' + (open ? ' expanded' : '')}>
    <div className="key-summary">
      <span aria-hidden="true" className={'emblem ' + id}><b>{labs[id].mark}</b></span>
      <div><strong>{labs[id].name}</strong><small className={info?.models.length ? 'positive' : ''}>
        {status}{info?.managed && ' · Server managed'}</small></div>
      {connected && <button type="button" disabled={busy} aria-label={'Refresh ' + labs[id].name + ' models'}
        onClick={() => change(id, 'GET')}><RefreshCw/></button>}
      {!info?.managed && unlocked && <button type="button" className="key-action"
        onClick={() => { setRemove(false); expand(open ? '' : id) }} disabled={busy}>
        {open ? <X aria-label="Close key editor"/> : connected ? 'Manage' : 'Connect'}
      </button>}
    </div>
    {info?.error && <p className="error">{info.error}</p>}
    {open && unlocked && !info?.managed && <form className="key-form" method="post" onSubmit={submit}>
      {!remove ? <>
        <label>{labs[id].name} API key
          <input name="secret" autoFocus type="password" autoComplete="off" spellCheck={false}
            minLength={12} maxLength={2048} required placeholder="Paste a private key"/>
        </label>
        <button className="primary" type="submit" disabled={busy}>
          <ShieldCheck/>{busy ? 'Checking…' : connected ? 'Verify and replace key' : 'Verify and save key'}
        </button>
        {connected && <button type="button" className="disconnect" onClick={() => setRemove(true)}
          disabled={busy}><Unplug/>Disconnect</button>}
      </> : <>
        <p>Remove the saved {labs[id].name} key from this server? Existing replays will stay available.</p>
        <button type="button" className="outline" disabled={busy}
          onClick={() => change(id, 'DELETE', { confirm: id })}>Remove saved key</button>
        <button type="button" className="disconnect" onClick={() => setRemove(false)}>Cancel</button>
      </>}
    </form>}
  </section>
}

function ExportPanel({ match }) {
  const [includeCards, setIncludeCards] = useState(false)
  const tournament = match.format === 'last-stand'
  return <section className="export-panel">
    <h3>{tournament ? 'Last Stand · ' : ''}{modes[match.mode]} · {tournament ? match.hands : match.pairs * 2} {tournament && match.hands === 1 ? 'hand' : 'hands'}</h3>
    <p>Heads-up no-limit Hold’em · Play chips<br/>{tournament
      ? '20 per seat · Rising blinds · Fixed seats'
      : '200 per seat · Blinds 1 / 2 · Seats swap each pair'}</p>
    {match.players.map(player => <div key={player}><strong>{playerInfo(player).full ?? player}</strong></div>)}
    <label className="check-row">
      <input type="checkbox" checked={includeCards} disabled={!match.done} onChange={e => setIncludeCards(e.target.checked)}/>
      Reveal completed {tournament ? 'hands' : 'pairs'} in export
    </label>
    <a className="export outline" href={'/api/matches/' + match.id + '/export' + (includeCards ? '?reveal=1' : '')}
      download><Download/>Export match JSON</a>
  </section>
}

export function Settings({ match, initialMode, initialFormat, watch, running, ModeButtons }) {
  const [mode, select] = useState(initialMode ?? match?.mode ?? 'tells')
  const [format, setFormat] = useState(initialFormat ?? match?.format ?? 'paired')
  const tournament = format === 'last-stand'
  const [tab, setTab] = useState('match')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busy, setBusy] = useState(false)
  const [expanded, setExpanded] = useState('')
  const [catalog, setCatalog] = useState({})
  const [pairs, setPairs] = useState('1')
  const [selection, setSelection] = useState(null)
  const controller = useRef('')
  const unlocked = !!controller.current
  const connected = Object.keys(labs).filter(id => catalog[id]?.models.length)
  // Suggest the connected labs, but let the controller pick every paid model.
  const seats = selection ?? (connected.length
    ? [connected[0], connected[1] ?? connected[0]].map(provider => ({ provider, model: '' }))
    : local.slice(0,2).map(model => ({ provider: 'ollama', model })))
  const choices = seats.map(seat => resolveSeat(catalog, seat))
  const players = choices.map(seat => seat.id)
  const paid = choices.some(seat => labs[seat.provider])
  const duplicate = !!players[0] && players[0] === players[1]

  function switchTab(name, lab = '') {
    setTab(name)
    setExpanded(lab)
    setError('')
    setNotice('')
  }
  function lock() {
    controller.current = ''
    setSelection(null)
    setCatalog({})
    setExpanded('')
    setNotice('')
    setError('')
  }
  async function call(url, method, data, token = controller.current) {
    if (!window.isSecureContext) throw new Error('Use HTTPS or localhost to manage the table.')
    return getJson(url, {
      method, redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      ...(data ? { body: JSON.stringify(data) } : {})
    })
  }
  async function perform(task) {
    if (busy) return
    setBusy(true)
    setError('')
    setNotice('')
    try { await task() }
    catch (err) {
      if (err.message.includes('valid controller')) lock()
      setError(err.message)
    } finally { setBusy(false) }
  }
  function unlock(e) {
    e.preventDefault()
    const input = e.currentTarget.elements.controller
    const token = input.value.trim()
    input.value = ''
    perform(async () => {
      const list = await call('/api/labs', 'GET', null, token)
      controller.current = token
      setCatalog(Object.fromEntries(list.map(info => [info.id, info])))
    })
  }
  function changeKey(id, method, data) {
    perform(async () => {
      const info = await call('/api/labs/' + id, method, data)
      setCatalog(previous => ({ ...previous, [id]: info }))
      setExpanded('')
      if (!info.error) setNotice(labs[id].name + (method === 'DELETE' ? ' disconnected.' :
        method === 'GET' ? ' models refreshed.' : ' connected. Choose a model in New match.'))
    })
  }
  function start(e) {
    e.preventDefault()
    if (!unlocked || !players.every(Boolean) || duplicate) return
    perform(async () => {
      const result = await call('/api/matches', 'POST', { format, mode, players,
        ...(tournament ? {} : { pairs: Number(pairs) }) })
      watch(result.id, 'live')
    })
  }

  return <div className="settings-body">
    <div className="segments settings-tabs">
      {Object.entries(tabs).map(([name, label]) => (name !== 'export' || match) &&
        <button type="button" disabled={busy} key={name} aria-pressed={tab === name}
          onClick={() => switchTab(name)}>{label}</button>)}
    </div>
    {tab !== 'export' && (!unlocked ? <form className="unlock" method="post" onSubmit={unlock}>
      <label>Controller key<input name="controller" type="password" autoComplete="off" required placeholder="Enter controller key"/></label>
      <button type="submit" className="outline" disabled={busy}><LockKeyhole/>{busy ? 'Loading…' : 'Unlock'}</button>
    </form> : <div className="unlocked">
      <span><ShieldCheck/>Controller unlocked</span><button disabled={busy} onClick={lock}>Lock</button>
    </div>)}
    {error && <p role="alert" className="error message">{error}</p>}
    {notice && <p role="status" className="message">{notice}</p>}
    {tab === 'keys' && <>
      <p className="hint">{unlocked ? 'Keys are encrypted on this server. Connecting a key loads its model list without starting a match.' :
        'Unlock with the table’s controller key to connect your AI providers.'}</p>
      {Object.keys(labs).map(id => <KeyRow key={id} id={id} info={catalog[id]} open={expanded === id}
        expand={setExpanded} unlocked={unlocked} change={changeKey} busy={busy}/>)}
    </>}
    {tab === 'match' && <form onSubmit={start} className="match-form">
      <FormatButtons format={format} select={setFormat}/>
      {tournament && <TournamentRules/>}
      <ModeButtons mode={mode} select={select}/>
      <p className="hint">{mode === 'tells' ? 'Models and spectators can see gestures.' : 'Only spectators can see gestures.'}</p>
      {choices.map((seat,i) => <Seat key={i} index={i} seat={seat} unlocked={unlocked}
        character={characterFor(seat.id, players[1 - i], i)}
        change={value => setSelection(seats.map((item, j) => j === i ? value : item))}
        connect={lab => switchTab('keys', lab)}/>)}
      {duplicate && <p className="error">Choose a different model or effort for one seat.</p>}
      {!tournament && <label className="pair-count">Deal pairs <span>{Number(pairs) * 2} hands</span>
        <input name="pairs" type="number" min={1} max={100} required value={pairs} onChange={e => setPairs(e.target.value)}/></label>}
      {paid && <p className="hint billing">{tournament
        ? 'Paid API calls continue until one player wins all 40 chips.'
        : 'Each cloud turn makes one API call. Provider charges apply.'}</p>}
      {running ? <button type="button" className="primary" onClick={() => watch(running.id, 'live')}><Radio/>Watch live match</button> :
        <button className="primary" type="submit" disabled={busy || !unlocked || duplicate || !players.every(Boolean)}>
          {unlocked ? <Check/> : <KeyRound/>}{tournament ? 'Start Last Stand' : 'Start match'}</button>}
    </form>}
    {tab === 'export' && match && <ExportPanel match={match}/>}
  </div>
}
