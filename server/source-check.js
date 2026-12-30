import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Hash application code only. Data, keys, logs and mutable configuration are
// outside the scope of the check. A mismatch latches until a trusted restart.
function fingerprint(root) {
  const hash = createHash('sha256')
  const files = ['dist/index.html']
  for (const directory of ['server', 'dist/assets']) {
    const entries = readdirSync(join(root, directory)).filter(name => name.endsWith('.js')).sort()
    if (!entries.length) throw new Error('Missing application build')
    for (const name of entries) files.push(directory + '/' + name)
  }
  for (const file of files) {
    const bytes = readFileSync(join(root, file))
    hash.update(JSON.stringify([file, bytes.length])).update(bytes)
  }
  return hash.digest('hex')
}

export function createCodeCheck(root = process.cwd()) {
  const expected = fingerprint(root)
  let intact = true
  return () => {
    if (intact) {
      try { intact = fingerprint(root) === expected }
      catch { intact = false }
    }
    return intact
  }
}

export function monitorSource(match, verify) {
  const controller = new AbortController()
  const audit = { checks: 0, intact: true }
  match.sourceAudit = audit
  function sample() {
    if (!audit.intact) return
    audit.checks++
    if (verify()) return
    audit.intact = false
    audit.afterEvents = match.events.length
    match.stopped = 'source'
    match.status = 'failed'
    controller.abort()
  }
  const timer = setInterval(sample, 3000)
  timer.unref()
  return {
    signal: controller.signal,
    check() {
      sample()
      controller.signal.throwIfAborted()
    },
    close() { clearInterval(timer) }
  }
}
