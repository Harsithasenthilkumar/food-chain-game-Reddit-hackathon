// In-memory stand-in for the Devvit Redis methods this app uses. For tests and the local preview only.
import {redis} from '@devvit/web/server'

const strings = new Map<string, string>()
const zsets = new Map<string, Map<string, number>>()
const hashes = new Map<string, Map<string, string>>()

export function resetFakeRedis(): void {
  strings.clear()
  zsets.clear()
  hashes.clear()
}

export function installFakeRedis(): void {
  redis.get = async key => strings.get(key)
  redis.set = async (key, value, options) => {
    if (options?.nx && strings.has(key)) return ''
    strings.set(key, value)
    return 'OK'
  }
  redis.incrBy = async (key, amount) => {
    const value = Number(strings.get(key) ?? 0) + amount
    strings.set(key, `${value}`)
    return value
  }
  redis.expire = async () => {}
  redis.hIncrBy = async (key, field, value) => {
    const h = hashes.get(key) ?? new Map<string, string>()
    hashes.set(key, h)
    const next = Number(h.get(field) ?? 0) + value
    h.set(field, `${next}`)
    return next
  }
  redis.hGetAll = async key => Object.fromEntries(hashes.get(key) ?? [])
  redis.zAdd = async (key, ...members) => {
    const z = zsets.get(key) ?? new Map<string, number>()
    zsets.set(key, z)
    let added = 0
    for (const m of members) {
      if (!z.has(m.member)) added++
      z.set(m.member, m.score)
    }
    return added
  }
  const sorted = (key: string): {member: string; score: number}[] =>
    [...(zsets.get(key) ?? new Map<string, number>())]
      .map(([member, score]) => ({member, score}))
      .sort((a, b) => a.score - b.score || a.member.localeCompare(b.member))
  redis.zRange = async (key, start, stop, options) => {
    const list = options?.reverse ? sorted(key).reverse() : sorted(key)
    const end = Number(stop) < 0 ? list.length + Number(stop) : Number(stop)
    return list.slice(Number(start), end + 1)
  }
  redis.zScore = async (key, member) => zsets.get(key)?.get(member)
  redis.zRank = async (key, member) => {
    const i = sorted(key).findIndex(e => e.member === member)
    return i < 0 ? undefined : i
  }
  redis.zCard = async key => zsets.get(key)?.size ?? 0
}
