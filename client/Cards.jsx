import React from 'react'

const suits = { h: '♥', d: '♦', s: '♠', c: '♣' }
const suitNames = { h: 'hearts', d: 'diamonds', s: 'spades', c: 'clubs' }
const layouts = {
  A: [[1, 2]],
  2: [[1, 0], [1, 4]],
  3: [[1, 0], [1, 2], [1, 4]],
  4: [[0, 0], [2, 0], [0, 4], [2, 4]]
}
layouts[5] = [...layouts[4], [1, 2]]
layouts[6] = [...layouts[4], [0, 2], [2, 2]]
layouts[7] = [...layouts[6], [1, 1]]
layouts[8] = [...layouts[7], [1, 3]]
layouts[9] = [...layouts[4], [0, 1.34], [2, 1.34], [0, 2.66], [2, 2.66], [1, 2]]
layouts.T = [...layouts[9].slice(0, 8), [1, 0.72], [1, 3.28]]

export function Card({ code }) {
  const [rank, suit] = code
  const symbol = suits[suit]
  const label = rank === 'T' ? '10' : rank
  return <div className={'face ' + suit} role="img" aria-label={label + ' of ' + suitNames[suit]} data-card={code}>
    <span className="index">{label}<span>{symbol}</span></span>
    {layouts[rank] ? <div className={'pips rank-' + rank}>
      {layouts[rank].map(([x,y]) => <span key={x + ',' + y} style={{
        left: x * 50 + '%', top: y * 25 + '%', rotate: y > 2 ? '180deg' : '0deg'
      }}>{symbol}</span>)}
    </div> : <img className="court" src={'/art/' + rank + '.webp'} alt=""/>}
  </div>
}

export function Board({ state, hand }) {
  const { board, street, result } = state
  const label = result?.reason === 'Showdown' ? result.ranks[result.winner ?? 0] : street
  return <div className="board">
    <div className="community" aria-label="Community cards">
      {Array.from({ length: 5 }, (_, i) => <div className={'slot ' + (board[i] ? 'dealt' : 'empty')}
        key={hand + '-' + i + (board[i] ?? '')}>
        {board[i] && <Card code={board[i]}/>}
      </div>)}
    </div>
    <div className={'street' + (label.length > 9 ? ' long' : '')}><i/>{label}<i/></div>
  </div>
}

export function HoleCards({ cards, folded, peek }) {
  return <div className={'hole ' + (folded ? (cards ? 'folding face-up' : 'folding') : peek ? 'lifted' : '')}
    aria-label={folded ? 'Folded' : cards ? 'Revealed cards' : 'Hole cards hidden'}>
    {[0, 1].map(i => <div className="private-card" key={i}>
      {cards ? <Card code={cards[i]}/> : <img src="/art/back.webp" alt=""/>}
    </div>)}
  </div>
}
