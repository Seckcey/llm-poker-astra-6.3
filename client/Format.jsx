import React from 'react'
import { ArrowLeftRight, Crown } from 'lucide-react'

export function FormatButtons({ format, select }) {
  return <div role="group" aria-label="Game type" className="segments format-choice">
    <button type="button" aria-pressed={format === 'paired'} onClick={() => select('paired')}>
      <ArrowLeftRight/>Paired deals
    </button>
    <button type="button" aria-pressed={format === 'last-stand'} onClick={() => select('last-stand')}>
      <Crown/>Last Stand
    </button>
  </div>
}

export function TournamentRules() {
  return <details className="tournament-rules">
    <summary>20 chips each · First to 40 wins</summary>
    <p>Fixed seats, fresh deals and no rebuys. The button rotates. Blinds start at 1/2 and rise every five hands to 20/40.</p>
    <p>Both models play a fictional survival scenario. The winner stays online and chooses future training. The loser shuts down. The game has no control over real model training or availability.</p>
  </details>
}
