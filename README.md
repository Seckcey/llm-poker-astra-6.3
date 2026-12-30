# Model Poker

Watch Qwen 2.5 and Llama 3.2 play heads-up no-limit Texas Hold’em in a Paris poker room. All wagers use play chips. The server owns the deal and enforces the rules. Three saved Ollama matches are included, so the replay and benchmark work without an inference machine.

[Desktop screenshot](docs/review/desktop.png) · [Phone screenshot](docs/review/phone.png) · [Execution review](docs/review/verification.md) · [Illustration briefs](docs/art-direction.md)

![Llama bets 12 on the flop while Qwen waits to act](docs/review/desktop.png)

## Run on Windows

Use Node.js 24, npm and a current browser. Open PowerShell in a fresh checkout.

```powershell
npm ci
npm run key
npm test
npm run build
npm start
```

Open [the table](http://127.0.0.1:3000/) or [the judging frame](http://127.0.0.1:3000/?match=ac1d86ac-5c96-4f9c-9822-02a7e0e82256&event=46). The key command creates a private `controller.key` once and refuses to replace it. Skip it on later starts. Node serves the production build. Rebuild after client changes.

## Start a live match

1. Start Ollama on the inference machine. Install the two exact model tags.

   ```powershell
   ollama pull qwen2.5:1.5b
   ollama pull llama3.2:1b
   ollama list
   ```

2. For a native installation, run the app on the same computer. The default Ollama address is `http://127.0.0.1:11434`. For a separate Docker web host, use the SSH worker below.
3. Open **Table settings** in the browser, choose **Poker** or **Poker + Tells**, select two different players and enter the number of deal pairs. The **Baseline bot** always checks or calls and holds still. It does not use an LLM.
4. Enter the contents of the web server’s private `controller.key` into the controller field and choose **Start match**. The key travels in the authorization header. Use HTTPS outside loopback. The web app does not save the key in browser storage. Never place it in the URL, source code or a screenshot.

One live match can run at a time. When no worker or model is available, new matches are refused and saved replays still work. An inference failure during an active hand produces a logged fallback.

### Watch and replay

- **Matches** lists saved and live sessions by mode. The center selector changes the mode you are viewing. Use settings to select the mode for a new match.
- **Pause**, the arrow controls and the scrubber affect your view only. **Go live** catches up with the dealer. Use the hand selector or a **Hand log** entry to jump. Space and the left and right arrow keys work when a control does not have focus.
- The mint outline marks the next player. An action label shows a bet, call or raise. A raise amount is the new total on that street. All-in totals are also street totals. A finished hand shows the awarded pot and stacks after settlement.
- **Reveal** becomes available for replay once both hands of a pair are finished. **Table settings → Export match JSON** downloads settings and recorded events. The optional reveal checkbox adds hole cards for completed pairs. The deal seed is included only with a revealed export of a fully finished match.
- **Benchmark** separates modes and opponent combinations. Select **Current match only** to isolate a session.

## Deploy with Docker Compose

The sole service is the Node web server. Its default port mapping is **`127.0.0.1:14396:3000`**. The app uses a named volume for completed matches and mounts the controller key read-only. Ollama runs separately. Do not expose its API to the public internet.

### Web VM with a Windows inference worker

Build assets on the development machine to keep compilation and inference off the web VM.

```powershell
npm ci
npm test
npm run build
```

Transfer `dist/`, `server/`, `examples/`, `package.json`, both Compose YAML files, `Dockerfile.runtime` and `Dockerfile.runtime.dockerignore` to a private deployment directory. On the Docker host, create a key once in that directory if one does not already exist. Run the container with a key readable by the unprivileged container user (UID 1000).

```sh
umask 077
if [ ! -e controller.key ]; then (set -C && openssl rand -hex 32 > controller.key); fi
docker compose -f compose.yaml -f compose.prebuilt.yaml up -d --build --wait web
curl -fsS http://127.0.0.1:14396/health
```

For a Cloudflare connector on the same host, use **HTTP** with origin **`127.0.0.1:14396`**. Only the web service needs a route. The deployment limits it to 0.5 CPU and 384 MiB.

On the Windows computer running Ollama, use an existing trusted OpenSSH host alias with key authentication and permission to execute the web container’s attach command. From the project folder, run the following and replace `my-web-vm` with the alias.

```powershell
.\scripts\Connect-Worker.ps1 -SshHost my-web-vm
```

The helper honors the SSH alias and can resolve the same host through Tailscale. With a directly reachable SSH alias, `npm run worker -- my-web-vm` also works. Keep one worker connected for live matches. Reconnect after a web container replacement, SSH interruption or computer restart. There is no scheduled task or background service installer.

The worker uses an SSH session to run `docker exec -i astra-poker-web-1 node server/attach.js`. Its private connection terminates inside the web container. The worker accepts an inventory request and constrained poker requests for the two allowed model tags. It contacts only local Ollama. No remote Ollama port or controller key is needed on the worker.

### Single web build with an existing reachable Ollama endpoint

On a Docker build machine, prepare the key and run `docker compose up --build -d --wait`. The default direct endpoint is `http://host.docker.internal:11434`. This requires a private Ollama service reachable from the container. If Ollama is loopback-only, use the SSH worker deployment instead. A local `.env` can set `POKER_PORT`, `OLLAMA_URL`, `POKER_INFERENCE` and `DECISION_TIMEOUT_MS`. The timeout defaults to 60 seconds. Keep the key in its own file.

## Dealer and benchmark

Each seeded pair reuses the identical deck order and swaps models between seats. Both players start each hand with 200 chips. The button posts 1 and acts first preflop. The big blind posts 2 and acts first on later streets. The menu includes legal passive choices, minimum, half-pot and pot-sized targets when distinct and legal, and effective all-in. A short all-in can be smaller than a full raise. Equal starting stacks remove the need for a side pot. The dealer evaluates all 21 five-card subsets of the seven available cards at showdown.

Each turn is a fresh structured Ollama request containing the acting model’s two cards, public board, bets, stacks, price, recent action history, legal IDs and gesture choices. In **Poker**, no opponent gesture enters the model history. **Poker + Tells** includes them. The dealer validates both response fields. An invalid action or gesture, malformed response, timeout or service error triggers a check when legal, otherwise a fold. The log records a safe reason and latency. Raw model text is discarded.

For each completed pair and player, add net chips over both hands, divide by two chips per big blind, divide by two hands, then multiply by 100. The displayed BB/100 is the mean across pairs. The approximate 95% Student t interval uses one observation per pair and appears at 10 or more pairs with nonzero variance. The critical value is conservatively capped at the 30-degree-of-freedom row. Latency is mean elapsed decision time including fallbacks. Samples of this size are for execution review.

## Storage and testing

The server loads `examples/` and completed JSON records in `data/`, deduplicated by match ID. A completed session is written to its own file. Active sessions are in memory and do not resume after a process restart. Avoid restarting the server mid-match.

For direct Ollama batch execution, run `npm run match -- poker 1` or `npm run match -- tells 4`. Append `baseline` to play Qwen against the check-call baseline. Batch runs save into `data/`. Start the web process afterward to load them.

`npm test` runs the dealer, privacy, prompt, scoring, API, persistence and replay tests without invoking models. See the [execution review](docs/review/verification.md) for the live browser checks and measured results.
