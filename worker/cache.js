// the edge cache for public GETs: feeds and the reader api. the cache api
// directly, since a bare Cache-Control depends on zone rules. caches.default
// needs a custom domain, not *.workers.dev

export const EDGE_CACHE_CONTROL = 'public, max-age=300, s-maxage=1800'

const CACHEABLE = [
  /^\/api\/discover\/new$/,
  /^\/api\/discover\/tag\/[^/]+$/,
  /^\/api\/discover\/search$/,
  /^\/api\/discover\/[^/]+\/rss$/,
  /^\/api\/discover\/[^/]+\/opml$/
]

export const isEdgeCacheable = (req) => {
  if (req.method !== 'GET') return false
  if (req.headers.get('authorization')) return false
  const { pathname } = new URL(req.url)
  return CACHEABLE.some(re => re.test(pathname))
}

const tag = (res, state) => {
  const out = new Response(res.body, res)
  out.headers.set('X-Edge-Cache', state)
  return out
}

export const withEdgeCache = async (req, ctx, build) => {
  const cache = globalThis.caches?.default
  if (!cache) return build()

  // Key on the URL alone so request headers can't fragment the cache
  const key = new Request(req.url, { method: 'GET' })

  const hit = await cache.match(key).catch(() => null)
  if (hit) return tag(hit, 'HIT')

  const res = await build()
  if (res.status !== 200) return res

  const out = tag(res, 'MISS')
  out.headers.set('Cache-Control', EDGE_CACHE_CONTROL)
  ctx.waitUntil(cache.put(key, out.clone()).catch(() => {}))
  return out
}
