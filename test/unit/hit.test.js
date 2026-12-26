import { createServer } from 'node:http'
import { unit as test } from '../testpup.js'
import { makeDb } from '../helpers/db.js'
import { shouldSkip, identifyRssFeed, trackHit, clearTitleCache } from '../../worker/hit.js'
import { saveFeed } from '../../worker/db-feeds.js'

test('shouldSkip: skips static extensions', t => { t.ok(shouldSkip('/assets/css/style.css')) })
test('shouldSkip: skips png', t => { t.ok(shouldSkip('/apple-touch-icon.png')) })
test('shouldSkip: skips mp3', t => { t.ok(shouldSkip('/pods/episode.mp3')) })
test('shouldSkip: skips js by extension', t => { t.ok(shouldSkip('/src/app.js')) })
test('shouldSkip: skips /api paths', t => { t.ok(shouldSkip('/api/discover/admin/status')) })
test('shouldSkip: does not skip /favicon locally (chalk classifies it centrally)', t => { t.falsy(shouldSkip('/favicon')) })
test('shouldSkip: does not skip /sitemap.xml locally (chalk classifies it centrally)', t => { t.falsy(shouldSkip('/sitemap.xml')) })
test('shouldSkip: does not skip manifest.json locally (chalk classifies it centrally)', t => { t.falsy(shouldSkip('/manifest.json')) })
test('shouldSkip: normal path is not skipped', t => { t.falsy(shouldSkip('/')) })
test('shouldSkip: a query string does not make a page skippable', t => { t.falsy(shouldSkip('/?t=javascript')) })
test('shouldSkip: extension check ignores query string', t => { t.ok(shouldSkip('/style.css?v=2')) })

test('identifyRssFeed: non-feed path returns null', async t => {
  const feed = await identifyRssFeed('/posts/hello', {})
  t.is(feed, null)
})

test('identifyRssFeed: a playlist feed is labeled with its title', async t => {
  clearTitleCache()
  const db = makeDb()
  await saveFeed(db, { id: 'abc123', slug: 'abc123', title: 'Cool Playlist', sources: [] })
  t.is(await identifyRssFeed('/api/discover/abc123/rss', { DISCOVER_DB: db }), 'Cool Playlist')
})

test('identifyRssFeed: an unknown playlist is labeled with its id', async t => {
  clearTitleCache()
  t.is(await identifyRssFeed('/api/discover/missing/rss', { DISCOVER_DB: makeDb() }), 'missing')
})

// feed readers poll all day: the title is looked up once, not on every poll
test('identifyRssFeed: playlist title lookup is memoized across polls', async t => {
  clearTitleCache()
  const db = makeDb()
  await saveFeed(db, { id: 'memo1', slug: 'memo1', title: 'Memo List', sources: [] })
  t.is(await identifyRssFeed('/api/discover/memo1/rss', { DISCOVER_DB: db }), 'Memo List')
  const afterFirst = db.queries
  t.is(await identifyRssFeed('/api/discover/memo1/rss', { DISCOVER_DB: db }), 'Memo List')
  t.is(await identifyRssFeed('/api/discover/memo1/rss', { DISCOVER_DB: db }), 'Memo List')
  t.is(db.queries, afterFirst)
})

// a real server standing in for chalk, keeping what it was sent
const chalk = async () => {
  const hits = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', chunk => { body += chunk })
    req.on('end', () => {
      hits.push({ secret: req.headers['x-hit-secret'], ...JSON.parse(body) })
      res.end('ok')
    })
  })
  await new Promise(resolve => server.listen(0, resolve))
  return { hits, url: `http://127.0.0.1:${server.address().port}/hit`, close: () => new Promise(resolve => server.close(resolve)) }
}

// sends one request through trackHit, returns what chalk got
const sendHit = async (path, { headers = { 'cf-connecting-ip': '1.2.3.4' }, env = {}, status } = {}) => {
  const chalkServer = await chalk()
  try {
    const req = new Request(`https://discover.brine.dev${path}`, { headers })
    await trackHit(req, { CHALK_URL: chalkServer.url, CHALK_HIT_SECRET: 'secret', DOMAIN_NAME: 'discover.brine.dev', ...env }, status)
    return chalkServer.hits
  } finally { await chalkServer.close() }
}

test('trackHit: forwards raw signal to chalk', async t => {
  const [hit] = await sendHit('/', { headers: { 'cf-connecting-ip': '1.2.3.4', 'user-agent': 'Mozilla/5.0' } })
  t.is(hit.secret, 'secret')
  t.is(hit.domain, 'discover.brine.dev')
  t.is(hit.path, '/')
  t.is(hit.ip, '1.2.3.4')
  t.is(hit.ua, 'Mozilla/5.0')
  t.is(hit.rss_feed, null)
})

test('trackHit: forwards the response status when provided', async t => {
  const [hit] = await sendHit('/nonexistent', { status: 404 })
  t.is(hit.status, 404)
})

test('trackHit: a playlist feed under /api is not skipped', async t => {
  clearTitleCache()
  const [hit] = await sendHit('/api/discover/unlisted/rss', { env: { DISCOVER_DB: makeDb() } })
  t.is(hit.rss_feed, 'unlisted')
})

test('trackHit: does not forward other /api requests', async t => {
  t.is((await sendHit('/api/discover/admin/status')).length, 0)
})

test('trackHit: does not forward asset requests', async t => {
  t.is((await sendHit('/assets/css/style.css')).length, 0)
})

test('trackHit: does nothing without CHALK_HIT_SECRET configured', async t => {
  t.is((await sendHit('/', { env: { CHALK_HIT_SECRET: undefined } })).length, 0)
})

// a fork with no CHALK_URL sends nothing anywhere
test('trackHit: does nothing without CHALK_URL configured', async t => {
  t.is((await sendHit('/', { env: { CHALK_URL: undefined } })).length, 0)
})

test('trackHit: does nothing without a resolvable IP', async t => {
  t.is((await sendHit('/', { headers: {} })).length, 0)
})

test('trackHit: respects discover_skip cookie', async t => {
  t.is((await sendHit('/', { headers: { 'cf-connecting-ip': '1.2.3.4', cookie: 'discover_skip=1' } })).length, 0)
})

// chrome opening a page: the headers and connection chalk weighs
const browserVisit = (url) => {
  const req = new Request(url, {
    headers: { 'cf-connecting-ip': '203.0.113.9', 'user-agent': 'Mozilla/5.0', 'sec-fetch-mode': 'navigate', 'accept-language': 'en-US,en;q=0.9', 'sec-ch-ua': '"Chromium";v="131"' }
  })
  Object.defineProperty(req, 'cf', { value: { tlsClientKeyExchangeGroup: 'X25519MLKEM768', clientTcpRtt: 22 } })
  return req
}

// what a browser sends and a script often doesn't, for chalk to weigh
test('trackHit: sends what the browser sent', async t => {
  const chalkServer = await chalk()
  try {
    await trackHit(browserVisit('https://discover.brine.dev/'), { CHALK_URL: chalkServer.url, CHALK_HIT_SECRET: 's', DOMAIN_NAME: 'discover.brine.dev' }, 200)
    const [hit] = chalkServer.hits
    t.is(hit.signals.fetchMode, 'navigate')
    t.is(hit.signals.lang, 'en-US,en;q=0.9')
    t.is(hit.signals.clientHints, '"Chromium";v="131"')
    t.is(hit.signals.tlsGroup, 'X25519MLKEM768')
    t.is(hit.signals.rtt, 22)
  } finally { await chalkServer.close() }
})
