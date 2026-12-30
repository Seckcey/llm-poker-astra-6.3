import { connect } from 'node:net'

const socket = connect(3091, '127.0.0.1')
process.stdin.pipe(socket).pipe(process.stdout)
socket.on('error', () => process.exit(1))
socket.on('close', () => process.exit(0))
process.stdin.on('end', () => socket.destroy())
