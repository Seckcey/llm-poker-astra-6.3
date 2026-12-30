import { writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'

writeFileSync('controller.key', randomBytes(32).toString('hex') + '\n', { flag: 'wx', mode: 0o600 })
console.log('Created controller.key. Keep this file private.')
