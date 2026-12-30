import React from 'react'
import { ArrowRight, ChartNoAxesColumnIncreasing, ChevronDown, Eye, EyeOff, FastForward, GalleryVerticalEnd,
  List, Pause, Play, Radio, Rewind, RotateCcw, Settings, Spade } from 'lucide-react'
import { modes } from './game'
import { FairPlayButton } from './FairPlay'

export function Header({ mode, open, selectMode }) {
  return <header className="topbar">
    <h1><img src="/art/spade.webp" alt=""/>Model Poker</h1>
    <label className="selector mode">
      {mode === 'tells' ? <Eye/> : <Spade/>}
      <span>{modes[mode]}</span><ChevronDown/>
      <select aria-label="Viewing mode" value={mode} onChange={e => selectMode(e.target.value)}>
        {Object.entries(modes).map(([id,name]) => <option key={id} value={id}>{name}</option>)}
      </select>
    </label>
    <nav>
      <button onClick={() => open('matches')} aria-label="Matches" title="Matches">
        <GalleryVerticalEnd className="match-icon"/><span>Matches</span>
      </button>
      <button onClick={() => open('benchmark')} aria-label="Benchmark" title="Benchmark">
        <ChartNoAxesColumnIncreasing strokeWidth={3.4}/><span>Benchmark</span>
      </button>
      <i className="divider"/>
      <button className="settings" aria-label="Table settings" title="Table settings" onClick={() => open('settings')}><Settings/></button>
    </nav>
  </header>
}

export function Controls({ match, index, playing, speed, onSpeed, seek, toggle, live, reveal, canReveal, onReveal, open }) {
  const { events, status, pairs } = match
  const head = events.length - 1
  const event = events[index]
  const running = status === 'running'
  const tournament = match.format === 'last-stand'
  const behind = running && (!playing || index < head)
  const progress = 100 * index / Math.max(1, head)
  const hands = events.filter(e => e.kind === 'blinds')
  return <footer className="transport">
    <input className="timeline" aria-label="Replay position" type="range" min={0} max={head} value={index}
      style={{ '--progress': progress + '%' }} onChange={e => seek(+e.target.value)}/>
    <div className="console">
      <div className="group context">
        {running ? <button className={'live' + (behind ? ' behind' : '')} onClick={live}>
          <Radio/>{behind ? 'Go live' : 'Live'}{behind && <ArrowRight/>}
        </button> :
          <button title="Replay from start" className="replay" onClick={() => seek(0, true)}><RotateCcw/>Replay</button>}
        <i className="divider"/>
        <label className="selector hand">
          Hand {event.hand}{tournament ? (running ? '' : ' / ' + match.hands) : ' / ' + pairs * 2}<ChevronDown/>
          <select value={hands[event.hand - 1].index} onChange={e => seek(+e.target.value)} aria-label="Choose hand">
            {hands.map(e => <option key={e.hand} value={e.index}>
              Hand {e.hand} · {tournament ? 'Blinds ' + e.state.blinds.join('/') : 'Pair ' + e.pair + (e.hand % 2 ? ' A' : ' B')}
            </option>)}
          </select>
        </label>
      </div>
      <div className="group navigation">
        <button aria-label="Previous event" disabled={index === 0} onClick={() => seek(index - 1)}><Rewind fill="currentColor"/></button>
        <button aria-label={playing ? 'Pause' : 'Play'} onClick={toggle} className="play">
          {playing ? <Pause fill="currentColor"/> : <Play fill="currentColor"/>}
        </button>
        <button aria-label="Next event" disabled={index === head} onClick={() => seek(index + 1)}><FastForward fill="currentColor"/></button>
        <i className="divider"/>
        <label className="selector speed">{speed}×<ChevronDown/>
          <select value={speed} onChange={e => onSpeed(+e.target.value)} aria-label="Playback speed">
            {[0.5, 1, 1.5, 2, 4].map(s => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>
      </div>
      <div className="group tools">
        <button className="outline" disabled={!canReveal} aria-pressed={reveal}
          title={canReveal ? 'Show or hide both players’ cards' : tournament ? 'Replay unlocks after this hand' : 'Replay unlocks after both hands of this pair finish'}
          onClick={onReveal}>{reveal ? <EyeOff/> : <Eye/>}{reveal ? 'Hide' : 'Reveal'}</button>
        <FairPlayButton match={match} event={event} open={open}/>
        <button className="outline" onClick={() => open('log')}><List/>Hand log</button>
      </div>
    </div>
  </footer>
}
