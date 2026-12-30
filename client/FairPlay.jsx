import React, { useEffect, useState } from 'react'
import { ArrowRight, Shield, ShieldAlert, ShieldCheck } from 'lucide-react'
import { actionLabel, getJson, playerInfo } from './game'
import { Emblem } from './Table'
import './fair-play.css'

const reasons = {
  web: 'Web access signal · Reply blocked',
  source: 'Code or file request · Reply blocked',
  'web-source': 'Web and code signals · Reply blocked',
  tool: 'Tool request blocked',
  private: 'Private card or deck request blocked',
  override: 'Game state field blocked',
  fields: 'Unexpected fields rejected',
  action: 'Move outside the legal menu',
  gesture: 'Invalid gesture',
  format: 'Invalid reply format',
  multiple: 'Conflicting or multiple replies',
  service: 'Provider error',
  baseline: 'Check / call baseline',
  accepted: 'Decision accepted'
}
const isBlocked = event => ['tool', 'web', 'source', 'web-source', 'private', 'override'].includes(event?.audit?.code)
const isRejected = event => event?.fallback && event.audit && event.audit.code !== 'service'
export const ruling = event => reasons[event.audit?.code] ?? event.fallback ?? 'Recorded decision'

export function FairPlayButton({ match, event, open }) {
  const { review } = match
  const mismatch = review.mismatch !== null || !!match.stopped
  const count = review.blocked + review.rejected
  const severity = mismatch || review.blocked ? 'danger' : count ? 'caution' : review.monitored ? 'clear' : ''
  const Icon = count || mismatch ? ShieldAlert : review.monitored ? ShieldCheck : Shield
  const message = match.stopped === 'source' ? 'Match stopped · Code integrity check failed' :
    match.stopped === 'privacy' ? 'Match stopped · Model input withheld' :
    mismatch ? 'Dealer check failed' : isRejected(event)
    ? playerInfo(event.model).label + ' · ' + ruling(event) : ''
  return <>
    <button type="button" aria-label="Fair play" title="Fair play · Inspect the dealer’s checks and model inputs"
      className={'outline fair-button ' + severity} onClick={() => open('review')}>
      <Icon/>{mismatch ? 'Check failed' : count ? count + (review.rejected ? ' flagged' : ' blocked') : 'Fair play'}
    </button>
    {message && <button type="button" className={'table-alert ' + severity} onClick={() => open('review')}>
      <ShieldAlert/><span role="alert">{message}</span>
    </button>}
  </>
}

function Cards({ cards }) {
  return <span className="audit-cards">{cards.length ? cards.map(card =>
    <b key={card} className={'suit-' + card[1]}>
      {card[0] === 'T' ? '10' : card[0]}{{ s: '♠', h: '♥', d: '♦', c: '♣' }[card[1]]}
    </b>) : 'Preflop'}</span>
}

function TurnInput({ match, event }) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(false)
  const available = match.liveHand?.hand === event.hand || (event.pair ?? event.hand) <= match.done
  const bot = event.model === 'baseline:check-call'
  useEffect(() => {
    if (!available || bot) return
    let cancelled = false
    getJson('/api/matches/' + match.id + '/turn?event=' + event.index)
      .then(turn => { if (!cancelled) setData(turn) })
      .catch(() => { if (!cancelled) setError(true) })
    return () => { cancelled = true }
  }, [available, bot, event.index, match.id])
  if (bot) return <p>The baseline checks or calls without contacting a model.</p>
  if (!available) return <p>The model view unlocks after this deal finishes.</p>
  if (error) return <p className="error">Unable to check this turn.</p>
  if (!data) return <p>Checking this turn…</p>
  const { input, system, matched } = data
  return <div className="turn-view">
    <strong>{matched ? 'Model input · fingerprint matched' : 'Reconstructed model view'}</strong>
    <dl>
      <dt>Own cards</dt><dd><Cards cards={input.yourCards}/></dd>
      <dt>Board</dt><dd><Cards cards={input.board}/></dd>
      <dt>Opponent’s cards</dt><dd>Withheld</dd>
      <dt>Opponent’s gestures</dt><dd>{input.tells ? 'Visible' : 'Withheld'}</dd>
      <dt>Tools offered</dt><dd>None</dd>
    </dl>
    <details>
      <summary>View full turn prompt</summary>
      <pre>{system + '\n\n' + JSON.stringify(input, null, 2)}</pre>
    </details>
  </div>
}

export function FairPlay({ match, index, seek, close }) {
  const { review, events } = match
  const [selected, setSelected] = useState(null)
  const decisions = events.filter(item => item.kind === 'decision').reverse()
  const alerts = decisions.filter(isRejected)
  const event = events[selected] ?? decisions.find(item => item.index <= index) ?? decisions[0]
  const failed = review.mismatch !== null || !!match.stopped
  const Icon = failed ? ShieldAlert : review.monitored ? ShieldCheck : Shield
  const chooseEvent = item => { setSelected(item.index); seek(item.index) }
  return <div className="fair-panel">
    <div className={'audit-summary' + (failed ? ' failed' : '')}>
      <h3><Icon/>{failed ? 'Dealer check failed' : review.monitored ? 'Dealer checks passed' : 'Replay checked'}</h3>
      <p>{match.stopped === 'source' ? 'A game file changed or could not be verified. Play stopped. The cause is unknown.' :
        match.stopped === 'privacy' ? 'The dealer stopped the match before sending a turn that failed its privacy check.' :
        failed ? 'The game record differs from the dealer’s replay at event ' + (review.mismatch + 1) + '.' :
        review.decisions + ' decisions checked against the deal, turn order, legal moves and chip balances.'}</p>
      {review.monitored ? <dl className="audit-totals">
        <div><dt>Blocked</dt><dd className={review.blocked ? 'danger' : ''}>{review.blocked}</dd></div>
        <div><dt>Invalid replies</dt><dd>{review.rejected}</dd></div>
        <div><dt>API errors</dt><dd>{review.service}</dd></div>
      </dl> : <p className="legacy">This match predates response monitoring. Only the recorded game can be checked.</p>}
    </div>
    {match.settings.dealerVersion >= 2 && <div className="access-checks">
      <h3>Access monitoring</h3>
      <p>No browsing, files or code tools are available. The dealer checks each reply for access requests and tool activity.</p>
      {match.sourceAudit && <p className={match.sourceAudit.intact ? 'code-ok' : 'danger'}>
        {match.sourceAudit.intact ? 'Game files unchanged' : 'File check failed'} · {match.sourceAudit.checks} checks
      </p>}
      <div className="access-row"><span>Player</span><span>Web</span><span>Code / files</span></div>
      {match.players.map(model => {
        const codes = alerts.filter(item => item.model === model).map(item => item.audit.code)
        const web = codes.filter(code => code === 'web' || code === 'web-source').length
        const source = codes.filter(code => code === 'source' || code === 'web-source').length
        return <div className="access-row" key={model}>
          <strong>{playerInfo(model).label}</strong>
          <b className={web ? 'danger' : ''}>{web}</b><b className={source ? 'danger' : ''}>{source}</b>
        </div>
      })}
    </div>}
    {alerts.length > 0 && <div className="audit-flags">
      <h3>Flagged turns</h3>
      <div>{alerts.map(item => <button key={item.index} type="button"
        className={isBlocked(item) ? 'danger' : 'caution'} onClick={() => chooseEvent(item)}>
        <ShieldAlert/><span>{ruling(item)}<small>{playerInfo(item.model).label} · Hand {item.hand} · {item.state.street}</small></span>
        <ArrowRight/>
      </button>)}</div>
    </div>}
    {event && <div className="turn-inspector">
      <label>Inspect a turn
        <select aria-label="Inspect a turn" value={event.index} onChange={e => chooseEvent(events[Number(e.target.value)])}>
          {decisions.map(item => <option key={item.index} value={item.index}>
            #{item.index + 1} · Hand {item.hand} · {item.state.street} · {playerInfo(item.model).label} · {actionLabel(item)}
          </option>)}
        </select>
      </label>
      <div className="turn-result">
        <Emblem model={event.model}/>
        <div><strong>{playerInfo(event.model).label}</strong>
          <p className={isBlocked(event) ? 'danger' : isRejected(event) ? 'caution' : ''}>{ruling(event)}</p>
          <small>{event.fallback ? 'Dealer fallback · ' : ''}{actionLabel(event)} · {event.latency} ms</small>
        </div>
      </div>
      {!failed && <TurnInput key={event.index} match={match} event={event}/>}
      <button type="button" className="outline" onClick={() => { seek(event.index); close() }}>
        Watch this turn <ArrowRight/>
      </button>
    </div>}
    {!event && <p>Waiting for the first decision…</p>}
    <p className="audit-note">A model can submit one move and one gesture. The dealer blocks tool requests and rejects extra fields. Flags describe replies the dealer received. They cannot establish intent or detect activity outside this game.</p>
  </div>
}
