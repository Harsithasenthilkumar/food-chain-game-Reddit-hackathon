// Deletes build output. Plain Node so it works on Windows, macOS and Linux.
import {readdirSync, rmSync} from 'node:fs'

rmSync('dist', {recursive: true, force: true})
for (const f of readdirSync('public'))
  if (/\.js(\.map)?$/.test(f)) rmSync(`public/${f}`)
