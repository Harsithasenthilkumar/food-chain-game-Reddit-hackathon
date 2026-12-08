// Play the real client against the real server code on your own machine, without Reddit.
// Usage: npm run build && node --experimental-strip-types scripts/local-preview.ts   → http://localhost:8787/game.html
// Uses an in-memory Redis and a fake signed-in player (add ?user=name to the URL to switch players).
import {readFile} from 'node:fs/promises'
import {createServer} from 'node:http'
import {extname, join, normalize} from 'node:path'
import {type Context, reddit, runWithContext} from '@devvit/web/server'
import {onReq} from '../src/server/server.ts'
import {installFakeRedis} from '../src/server/test/fakeRedis.ts'
import {dayNumber} from '../src/shared/api.ts'

installFakeRedis()
// There's no real post here, so result comments are printed instead of posted.
reddit.submitComment = (async (o: {text?: string}) => {
  console.log(`[comment] ${o.text}`)
  return {}
}) as unknown as typeof reddit.submitComment
const port = Number(process.env.PORT ?? 8787)
const types: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.map': 'application/json',
  '.png': 'image/png',
}

createServer(async (req, rsp) => {
  const url = new URL(req.url ?? '/', `http://localhost:${port}`)
  if (url.pathname.startsWith('/api/')) {
    const name =
      new URL(req.headers.referer ?? url.href).searchParams.get('user') ?? 'you'
    req.url = url.pathname
    const ctx = {
      appName: 'food-chain-daily',
      postId: 't3_local',
      postData: {day: dayNumber(Date.now())},
      userId: `t2_${name}`,
      username: name,
    }
    await runWithContext(ctx as unknown as Context, () => onReq(req, rsp))
    return
  }
  const file = normalize(
    join('public', url.pathname === '/' ? 'game.html' : url.pathname),
  )
  if (!file.startsWith('public')) {
    rsp.writeHead(403).end()
    return
  }
  try {
    const body = await readFile(file)
    rsp
      .writeHead(200, {
        'Content-Type': types[extname(file)] ?? 'application/octet-stream',
      })
      .end(body)
  } catch {
    rsp.writeHead(404).end('not found')
  }
}).listen(port, () =>
  console.log(`Food Chain preview: http://localhost:${port}/game.html`),
)
