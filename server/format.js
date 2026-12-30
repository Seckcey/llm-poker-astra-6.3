import { deal, startHand, LAST_STAND_STACK } from './dealer.js'

export const isTournament = settings => settings.format === 'last-stand'

export function buttonFor(settings, hand) {
  return isTournament(settings) ? (settings.firstButton + hand - 1) % 2 : 0
}

export function dealForHand(settings, hand) {
  const dealNumber = isTournament(settings) ? hand : Math.ceil(hand / 2)
  return deal(settings.seed, dealNumber, buttonFor(settings, hand))
}

export function openingState(settings, hand, prior) {
  if (!isTournament(settings)) return startHand()
  return startHand({ hand, button: buttonFor(settings, hand),
    startingStacks: prior?.stacks ?? [LAST_STAND_STACK, LAST_STAND_STACK] })
}

export function finished(settings, hand, state) {
  if (!state?.result) return false
  return isTournament(settings) ? state.stacks.includes(0) : hand === settings.pairs * 2
}
