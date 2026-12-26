// chalk does the classifying. this only skips what isn't a visit and names
// discover's feed routes, which only discover knows
import { getFeed } from './db-feeds.js'

// Playlist titles only label analytics events, so a stale title is harmless.
// Memoize per isolate so frequent RSS polling doesn't query D1 on every hit.
const TITLE_TTL_MS = 60 * 60 * 1000
const TITLE_CACHE_MAX = 500
const titleCache = new Map()

export const clearTitleCache = () => titleCache.clear()

const playlistLabel = async (env, id) => {
  const cached = titleCache.get(id)
  if (cached && cached.expires > Date.now()) return cached.label
  const feed = await getFeed(env.DISCOVER_DB, id).catch(() => null)
  const label = feed?.title || id
  if (titleCache.size >= TITLE_CACHE_MAX) titleCache.clear()
  titleCache.set(id, { label, expires: Date.now() + TITLE_TTL_MS })
  return label
}

const SKIP_PATHS = ['/api']

const SKIP_EXTENSIONS = [
  '.bak', '.css', '.ico', '.gz', '.jpg', '.js', '.mp3', '.otf', '.png', '.rar', '.svg', '.tar', '.ttf', '.woff', '.woff2', '.zip'
]

export const shouldSkip = (path) => {
  if (SKIP_PATHS.some(prefix => path.startsWith(prefix))) return true
  const lower = path.toLowerCase().split('?')[0]
  return SKIP_EXTENSIONS.some(extension => lower.endsWith(extension))
}

// Returns a feed identifier string if the path is one of discover's RSS
// routes, else null. Checked ahead of shouldSkip since several of these
// live under /api, which is otherwise skipped.
export async function identifyRssFeed (path, env) {
  const playlist = path.match(/^\/api\/discover\/([^/]+)\/rss$/)
  if (playlist) return playlistLabel(env, playlist[1])

  return null
}

export async function trackHit (req, env, status) {
  // a fork with no CHALK_URL sends nothing anywhere
  if (!env.CHALK_URL || !env.CHALK_HIT_SECRET) return

  const url = new URL(req.url)
  const path = url.searchParams.get('path') || (url.pathname + (url.search || ''))
  if (path.length > 500) return
  if (req.headers.get('cookie')?.includes('discover_skip=1')) return

  const ip = req.cf?.clientIp ||
    req.headers.get('cf-connecting-ip') ||
    req.headers.get('x-forwarded-for')?.split(',')[0].trim() ||
    null
  if (!ip) return

  const rssFeed = await identifyRssFeed(path, env)
  if (!rssFeed && shouldSkip(path)) return

  const ua = req.headers.get('user-agent') || ''
  const cf = req.cf || {}

  const referer = req.headers.get('referer') || ''
  let referrer = ''
  try {
    if (referer && new URL(referer).hostname !== new URL(req.url).hostname) referrer = referer
  } catch {}

  await fetch(env.CHALK_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-hit-secret': env.CHALK_HIT_SECRET },
    body: JSON.stringify({
      domain: env.DOMAIN_NAME,
      path,
      referrer,
      ua,
      ip,
      country: cf.country,
      city: cf.city,
      region: cf.region,
      asn: cf.asn,
      as_organization: cf.asOrganization,
      http_protocol: cf.httpProtocol,
      rss_feed: rssFeed,
      status,
      ts: Date.now(),
      signals: hitSignals(req)
    })
  }).catch(() => {})
}

// what a browser sends opening a page and a script often doesn't, for chalk
// to weigh. all of it is already on the request: no extra fetch, no write
export const hitSignals = (req) => {
  const header = name => req.headers.get(name) || undefined
  const cf = req.cf || {}
  return {
    fetchMode: header('sec-fetch-mode'),
    fetchDest: header('sec-fetch-dest'),
    fetchSite: header('sec-fetch-site'),
    fetchUser: header('sec-fetch-user'),
    lang: header('accept-language'),
    accept: header('accept'),
    encoding: cf.clientAcceptEncoding || header('accept-encoding'),
    clientHints: header('sec-ch-ua'),
    platform: header('sec-ch-ua-platform'),
    upgrade: header('upgrade-insecure-requests'),
    priority: cf.requestPriority || header('priority'),
    tlsVersion: cf.tlsVersion,
    tlsGroup: cf.tlsClientKeyExchangeGroup,
    tlsCiphers: cf.tlsClientCiphersSha1,
    tlsExtensions: cf.tlsClientExtensionsSha1,
    tlsHelloLength: cf.tlsClientHelloLength,
    rtt: cf.clientTcpRtt ?? cf.clientQuicRtt
  }
}
