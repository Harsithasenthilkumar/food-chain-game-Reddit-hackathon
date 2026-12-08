// Rebuilds client and server on every save. Plain Node so it works on Windows, macOS and Linux.
import {spawn} from 'node:child_process'

const kids = ['build:client', 'build:server'].map(script =>
  spawn('npm', ['run', script, '--', '--watch=forever'], {
    stdio: 'inherit',
    shell: true,
  }),
)
for (const kid of kids)
  kid.on('exit', code => {
    if (code) {
      for (const k of kids) k.kill()
      throw Error(`watch: a build stopped with code ${code}`)
    }
  })
