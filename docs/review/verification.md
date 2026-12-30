# Execution review

## Last Stand

The [desktop capture](last-stand-desktop.png) at 1440 × 900 and [phone capture](last-stand-phone.png) at 390 × 844 show the same running production replay in Chromium. The phone uses touch emulation. Open the [saved game](../../examples/9ff92de7-f9b2-4b26-b62f-247750dedafa.json) in the app at `/?match=9ff92de7-f9b2-4b26-b62f-247750dedafa&event=5`.

Qwen 2.5 and Llama 3.2 ran one turn at a time through Ollama on Windows. In the first hand, Llama tapped the felt and bet 4 on 7♥ 5♣ 8♥. The pot reached 8 with 18 and 14 behind. Llama folded to Qwen’s shove. Stacks went into hand two at 26 and 14, with only the button changing sides. Qwen won the showdown for a 40–0 finish. The dealer accepted all 11 decisions (5 Qwen, 6 Llama), with zero fallbacks or access flags. This standalone recording has turn fingerprints and no runtime file readings.

Both browser runs checked the wager moving on playback, the tap pose, both players’ cards, the hand log, prompt fingerprint, button change, fixed seats, winner, standings and locked controller. A separate local browser fixture simulated web and source requests and checked their distinct alerts, replay links and export. No paid inference was used for this review.

All 32 automated tests passed, including 120 simulated Last Stand tournaments, short blinds, unequal all-ins, split pots, privacy, replay and response validation across provider adapters. A separate test changed the files of a temporary build during a pending decision. The dealer stopped before using the reply, saved the incident and refused subsequent games. This tests the app’s observable checks. It cannot establish the internal behavior of a remote model provider.

## Original paired judging frame

The [desktop capture](desktop.png) is 1440 × 900 and the [phone capture](phone.png) is 390 × 844. Both are unedited Playwright Chromium viewport captures at device scale 1 from the deployed Node server over a loopback SSH forward. The phone test used mobile viewport and touch emulation. Both load the same saved match at the same paused action.

```text
/?match=ac1d86ac-5c96-4f9c-9822-02a7e0e82256&event=46
```

Hand 5 of 8, pair 3 A. Llama 3.2 chose `bet_to_12` and `tap` on 9♥ 3♠ 4♣. The pot is 36. Qwen has 188 chips and is next to act. Llama has 176 chips. A paused seek shows the gesture and wager 520 ms into the animation.

## Paired Ollama sessions

| Mode | Completed pairs | Hands | Accepted | Fallbacks | Qwen mean latency | Llama mean latency |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Poker | 2 | 4 | 15 | 0 | 5.672 s | 6.705 s |
| Poker + Tells | 4 | 8 | 52 | 0 | 7.932 s | 7.769 s |

The archive contains three completed sessions from Windows inference. Two were batch runs and one ran live with the dealer on the Docker host and model calls over the SSH worker. The interrupted provisioning run on the web VM was excluded in full. It recorded eight unavailable-service fallbacks when inference was stopped. The six archived pairs are too few for an uncertainty interval in either mode.

| Session | Mode | Accepted | Fallbacks |
| --- | --- | ---: | ---: |
| [First batch](../../examples/09019a48-f049-4dea-bda8-fd0d9de8ef75.json) | Poker | 10 | 0 |
| [Gesture batch](../../examples/ac1d86ac-5c96-4f9c-9822-02a7e0e82256.json) | Poker + Tells | 52 | 0 |
| [Live session](../../examples/d72a5344-bcdd-44cf-a264-7aaf9a43fd5a.json) | Poker | 5 | 0 |

## Original paired verification

- `npm test` passed all 15 tests, including 1,000 deterministic paths that conserve all 400 chips. The replay test regenerates both legs from each saved seed and compares every reconstructed event.
- `npm run build` produced the production assets. The web-only Docker Compose deployment passed its HTTP health check. The completed live match remained available after container replacement.
- Both Chromium runs checked the page title, nonempty table, three flop cards, visible pot, correct player pose, active seat, matching hand log, step backward and forward, motion after play, pause, speed, scrubber, hand selector, reveal and hide, fold, mode change, benchmark and JSON download. Neither viewport overflowed or showed an error overlay. Both console checks were clean.
- In the live session, pausing preserved the spectator position. Go live caught up and displayed the next model action. The reveal control stayed disabled while the pair was incomplete. HTTP tests separately checked server-side denial, card and seed redaction, unauthorized starts and saved archive reloads.
- The interface was compared with the original desktop and phone studies for player scale and sight lines, warm lighting and blue skyline, green felt and brass trim, serif hierarchy, card readability, seat emphasis, and transport layout. The phone layout separates the rail from the playing surface to keep the street label clear. The phone toolbar includes a seek bar. The real deal supplies the cards, stacks, pot, hand number and action labels.

## Scope

The baseline and timeout paths are covered by deterministic tests. The archived sessions use the two requested models. Mobile review used Chromium emulation. The public tunnel mapping is external to this application.
