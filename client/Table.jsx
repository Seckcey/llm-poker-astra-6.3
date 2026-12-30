import React, { useLayoutEffect, useRef } from 'react'
import { Bot, Coins, Crown } from 'lucide-react'
import { Board, HoleCards } from './Cards'
import { characterFor, eventLabel, gestures, labs, playerInfo, playerStatus } from './game'

export function Emblem({ model }) {
  const type = playerInfo(model).id
  return <span className={'emblem ' + type} aria-hidden="true">
    {type === 'qwen' ? <svg viewBox="0 0 48 48" fill="currentColor">
      {[0,120,240].map(rotation => <g key={rotation} transform={'rotate(' + rotation + ' 24 24)'}>
        <path d="M24 1 10 25h10L33 1Z" opacity=".95"/>
        <path d="m24 1 5 8h13l-5 8H23l-4-7Z" opacity=".63"/>
      </g>)}
    </svg> : type === 'llama' ? <svg viewBox="0 0 50 48">
      <path d="M25 23C19 14 16 10 12 11 5 12 1 29 5 35 12 44 18 32 25 21 30 12 35 8 40 13 45 18 49 35 41 37 35 39 30 31 25 23Z"
        fill="none" stroke="currentColor" strokeWidth="4.8" strokeLinecap="round"/>
    </svg> : labs[type] ? <b>{labs[type].mark}</b> : <Bot/>}
  </span>
}

function Player({ seat, event, holes }) {
  const { state, seats, gesture } = event
  const model = seats[seat]
  const info = playerInfo(model)
  const swapped = !state.hand && event.hand % 2 === 0
  const character = characterFor(model, seats[1 - seat], swapped ? 1 - seat : seat)
  const stack = state.stacks[seat]
  const short = stack < (state.hand ? 8 : 80)
  const flipped = (character === 'fox') !== (seat === 0)
  const pose = event.seat === seat ? gesture : 'still'
  const active = state.actor === seat
  const winner = state.result?.winner === seat
  const folded = event.seat === seat && event.move.action === 'fold'
  return <div className={'seat ' + (seat ? 'right' : 'left')}>
    <div className={'player ' + character + ' ' + pose} data-pose={pose} role="img"
      aria-label={info.label + ' · ' + gestures[pose]}>
      <div className={flipped ? 'reverse' : ''}>
        {pose === 'tap' && <span aria-hidden="true" className="tap-mark" key={'tap-' + event.index}/>}
        <img className="portrait" key={event.seat === seat ? event.index : 'idle'}
          src={'/art/' + character + '-' + pose + '.webp'} alt="" draggable="false"/>
      </div>
    </div>
    <div className="belongings">
      <div className={'chips' + (state.stacks[seat] ? '' : ' depleted')} aria-hidden="true">
        <img className={short ? 'short' : ''} src={short ? '/art/wager.webp' : '/art/red.webp'} alt=""/>
        {stack >= (state.hand ? 15 : 25) && <img src="/art/gold.webp" alt=""/>}
      </div>
      <HoleCards cards={holes?.[seat]} folded={folded} peek={!holes && pose === 'peek'}/>
    </div>
    <div className={'plate' + (active ? ' active' : '') + (winner ? ' winner' : '')}>
      {state.button === seat && <span className="dealer-button" role="img" aria-label="Dealer button and small blind" title="Button · Small blind">D</span>}
      <Emblem model={model}/>
      <div className="identity">
        <h2 className={info.level ? 'cloud-name' : undefined} title={info.full}>
          <span>{info.name}</span>{info.level && <small>{info.level}</small>}
        </h2>
        <div className="stack-line">
          <span className="stack" aria-label={state.stacks[seat] + ' chips'}>
            <Coins strokeWidth={2.5}/>{state.stacks[seat]}
          </span>
          <span className="status">{active && <i/>}{playerStatus(event, seat)}</span>
        </div>
      </div>
    </div>
  </div>
}

export function Table({ event, holes, playing, speed }) {
  const stage = useRef(null)
  const prev = useRef(null)
  const { state, kind, seat, paid } = event
  // A paused seek shows the expressive middle frame. Pausing in motion keeps
  // the exact position of the cards and chips that was on screen.
  useLayoutEffect(() => {
    const changed = prev.current !== event.index
    for (const animation of stage.current.getAnimations({ subtree: true })) {
      if (animation.playState === 'finished') continue
      if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
        animation.finish()
        continue
      }
      animation.playbackRate = speed
      if (playing) animation.play()
      else {
        animation.pause()
        if (changed) animation.currentTime = 520
      }
    }
    prev.current = event.index
  }, [event.index, playing, speed])
  const award = state.result
  const champion = state.hand && award && state.stacks.includes(0) ? playerInfo(event.seats[award.winner]) : null
  return <main ref={stage} className="stage" aria-label="Poker table" data-event={event.index}>
    <img className="room" alt="" src="/art/room.webp" draggable="false"/>
    <div className="felt" aria-hidden="true"><div/><div/><div/></div>
    {state.hand && <div className={'tournament-sign' + (champion ? ' champion' : '')} aria-live="polite">
      <Crown/>
      {champion ? <div><small>Last Stand champion</small>
        <strong>{champion.label} · 40 chips</strong></div>
        : <><strong>Last Stand</strong><span>Blinds {state.blinds.join(' / ')}</span></>}
    </div>}
    <p className="sr" aria-live="polite">{eventLabel(event)}</p>
    {[0,1].map(i => <Player key={event.hand + '-' + i} seat={i} event={event} holes={holes}/>)}
    <div className="pot">
      <img src="/art/pot.webp" alt=""/>
      <strong>{award?.winner === null ? 'Split' : 'Pot'} <b>{award?.pot ?? state.pot}</b></strong>
    </div>
    {kind === 'decision' && paid > 0 && <div className={'wager ' + (seat ? 'from-right' : 'from-left')}
      key={event.index} aria-label={paid + ' chips wagered'}>
      <img src="/art/wager.webp" alt=""/>
    </div>}
    <Board state={state} hand={event.hand}/>
  </main>
}
