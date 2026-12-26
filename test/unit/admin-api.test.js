// The admin API through the real router, on a real database, fetching
// real feeds from a local web of blogs.
import { unit as test } from '../testpup.js'
import { makeDb, rows } from '../helpers/db.js'
import { makeWeb } from '../helpers/web.js'
import { handleDiscover } from '../../worker/discover.js'
import { createSession } from '../../worker/db-auth.js'
import { saveFeed, getFeed } from '../../worker/db-feeds.js'
import { saveSourceData, getStaleSourceMeta } from '../../worker/db-sources.js'
import { savePostTags } from '../../worker/db-search.js'
import { saveCandidates, getCandidates, getPending, savePending } from '../../worker/db-moderation.js'

const OWNER = 'owner-pubkey'

const setup = async () => {
  const db = makeDb()
  const hour = Date.now() + 3600000
  await createSession(db, 'owner-tok', OWNER, hour)
  await createSession(db, 'other-tok', 'someone-else', hour)
  await createSession(db, 'stale-tok', OWNER, Date.now() - 1000)
  const env = { DISCOVER_DB: db, OWNER, DOMAIN_NAME: 'discover.test' }
  const call = async (method, path, body, token = 'owner-tok') => {
    const headers = { 'content-type': 'application/json', 'CF-Connecting-IP': '203.0.113.9' }
    if (token) headers.authorization = `Bearer ${token}`
    const res = await handleDiscover(new Request(`https://discover.test${path}`, {
      method, headers, body: body ? JSON.stringify(body) : undefined
    }), env, { waitUntil () {} })
    return { status: res.status, body: await res.json() }
  }
  return { db, call }
}

// a blog whose feed carries whole posts, and one that sends teasers
const FULL = { posts: [1, 2, 3].map(() => ({ text: `<p>${'word '.repeat(160)}</p>` })) }
const TEASER = { truncated: true, posts: [{}, {}, {}] }

// a local web for one test, closed when it's done
const withWeb = async (blogs, fn) => {
  const web = await makeWeb(blogs)
  try { await fn(web) } finally { await web.close() }
}

// the gate

test('admin: no token, a non-owner and an expired session are all turned away', async t => {
  const { call } = await setup()
  t.is((await call('GET', '/api/discover/admin/status', null, null)).status, 401)
  t.is((await call('GET', '/api/discover/admin/status', null, 'other-tok')).status, 401)
  t.is((await call('GET', '/api/discover/admin/status', null, 'stale-tok')).status, 401)
  t.is((await call('GET', '/api/discover/admin/status', null, 'made-up')).status, 401)
})

test('admin: the owner gets in', async t => {
  const { call } = await setup()
  t.is((await call('GET', '/api/discover/admin/status')).status, 200)
})

// curate

const cand = (domain, more = {}) => ({ domain, score: 1, sources: ['a.test'], firstSeen: '2026-11-19', probedAt: new Date().toISOString(), feedUrl: `https://${domain}/feed`, stats: { posts: 4, fullText: true, linksBack: [] }, rejected: null, ...more })

test('curate: only passing candidates show, link-backs first, each with its stats line', async t => {
  const { db, call } = await setup()
  await saveCandidates(db, [
    cand('plain.test'),
    cand('neighbor.test', { stats: { posts: 4, fullText: true, perMonth: 3, authors: 1, linksBack: ['a.test'] } }),
    cand('teaser.test', { rejected: 'truncated' }),
    cand('nofeed.test', { feedUrl: null, stats: null })
  ])
  const { body } = await call('GET', '/api/discover/admin/curate')
  t.deepEqual(body.candidates.map(candidate => candidate.domain), ['neighbor.test', 'plain.test'])
  t.is(body.candidates[0].line, '3 posts/mo · 1 author · full text · links back to 1')
})

test('curate: pending rows carry stats and warn about a blog already here', async t => {
  const { db, call } = await setup()
  await saveSourceData(db, 'https://www.old.test/feed', { posts: [] })
  await savePending(db, [
    { url: 'https://old.test/rss.xml', title: 'again', stats: { posts: 3, fullText: true } },
    { url: 'https://new.test/feed', title: 'new' }
  ])
  const { body } = await call('GET', '/api/discover/admin/curate')
  const again = body.pending.find(waiting => waiting.title === 'again')
  t.is(again.duplicateOf, 'https://www.old.test/feed')
  t.is(again.line, 'full text')
  t.is(body.pending.find(waiting => waiting.title === 'new').duplicateOf, null)
})

test('curate: approving moves a candidate to pending with its stats', async t => {
  const { db, call } = await setup()
  await saveCandidates(db, [cand('good.test', { stats: { posts: 4, fullText: true, linksBack: ['a.test'] } })])
  await call('POST', '/api/discover/admin/curate/approve', { domain: 'good.test', feedUrl: 'https://good.test/feed' })
  t.is((await getCandidates(db)).length, 0)
  const [waiting] = await getPending(db)
  t.is(waiting.url, 'https://good.test/feed')
  t.deepEqual(waiting.stats.linksBack, ['a.test'])
})

test('curate: dismissing removes the candidate and remembers the domain', async t => {
  const { db, call } = await setup()
  await saveCandidates(db, [cand('meh.test')])
  await call('DELETE', '/api/discover/admin/curate/candidate', { domain: 'meh.test' })
  t.is((await getCandidates(db)).length, 0)
  t.deepEqual(rows(db, 'SELECT domain FROM dismissed_domains').map(row => row.domain), ['meh.test'])
})

test('delete source: the cut blog is remembered so curate does not offer it back', async t => {
  const { db, call } = await setup()
  await saveSourceData(db, 'https://feeds.feedburner.com/cut', { siteUrl: 'https://cut.test/', posts: [] })
  await call('DELETE', '/api/discover/admin/source', { url: 'https://feeds.feedburner.com/cut' })
  t.deepEqual(rows(db, 'SELECT domain FROM dismissed_domains').map(row => row.domain), ['cut.test'])
})

test('reject pending: the blog is remembered so curate does not offer it back', async t => {
  const { db, call } = await setup()
  await savePending(db, [{ url: 'https://www.nope.test/feed', title: 'nope', submittedAt: '2026-11-28' }])
  await call('DELETE', '/api/discover/admin/pending', { url: 'https://www.nope.test/feed' })
  t.is((await getPending(db)).length, 0)
  t.deepEqual(rows(db, 'SELECT domain FROM dismissed_domains').map(row => row.domain), ['nope.test'])
})

// adding a source

test('add source: a second feed from a blog already here asks first and fetches nothing', async t => {
  const { db, call } = await setup()
  await withWeb({ example: FULL, 'www.example': FULL }, async web => {
    await saveSourceData(db, web.feed('example'), { posts: [] })
    const { body } = await call('POST', '/api/discover/admin/source', { url: web.feed('www.example') })
    t.is(body.duplicateOf, web.feed('example'))
    t.is(web.hits.length, 0)
    t.is(rows(db, 'SELECT url FROM sources').length, 1)
  })
})

test('add source: force adds it anyway', async t => {
  const { db, call } = await setup()
  await withWeb({ example: FULL, 'www.example': FULL }, async web => {
    await saveSourceData(db, web.feed('example'), { posts: [] })
    const { body } = await call('POST', '/api/discover/admin/source', { url: web.feed('www.example'), force: true })
    t.ok(body.ok)
    t.is(rows(db, 'SELECT url FROM sources').length, 2)
  })
})

test('add source: the exact same feed is just "existing"', async t => {
  const { db, call } = await setup()
  await saveSourceData(db, 'https://example.test/feed', { posts: [] })
  const { body } = await call('POST', '/api/discover/admin/source', { url: 'https://example.test/feed' })
  t.ok(body.existing)
})

// removing a source from a playlist

test('playlist remove: taking a blog out of its last playlist keeps the blog', async t => {
  const { db, call } = await setup()
  const url = 'https://shared.test/feed'
  await saveSourceData(db, url, { posts: [{ url: 'https://shared.test/1', title: 'one' }] })
  await savePostTags(db, url, [{ url: 'https://shared.test/1', tags: ['x'], date: '2026-11-01' }])
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: [url] })
  await saveFeed(db, { id: 'p2', slug: 'p2', title: 'two', sources: [url] })

  await call('DELETE', '/api/discover/admin/p1/sources', { url })
  t.is(rows(db, 'SELECT url FROM sources').length, 1)
  t.is(rows(db, 'SELECT * FROM post_tags').length, 1)

  await call('DELETE', '/api/discover/admin/p2/sources', { url })
  t.deepEqual((await getFeed(db, 'p2')).sources, [])
  t.is(rows(db, 'SELECT url FROM sources').length, 1)
  t.is(rows(db, 'SELECT * FROM post_tags').length, 1)
  // and the sources list still shows it, so it can go in another playlist
  const { body } = await call('GET', '/api/discover/admin/sources')
  t.deepEqual(body.map(source => source.url), [url])
  // the cron's list doesn't
  t.deepEqual(await getStaleSourceMeta(db), [])
})

test('playlist delete: the blogs keep their other playlists', async t => {
  const { db, call } = await setup()
  const url = 'https://shared.test/feed'
  await saveSourceData(db, url, { posts: [{ url: 'https://shared.test/1', title: 'one' }] })
  await saveFeed(db, { id: 'old', slug: 'old', title: 'old', sources: [url] })
  await saveFeed(db, { id: 'new', slug: 'new', title: 'new', sources: [url] })

  await call('DELETE', '/api/discover/admin/old')
  t.is(await getFeed(db, 'old'), null)
  t.deepEqual((await getFeed(db, 'new')).sources, [url])
  t.deepEqual(rows(db, 'SELECT feed_id FROM feed_sources').map(row => row.feed_id), ['new'])
})

// validate

test('validate: excerpts, same blog, and exact duplicates each get their status', async t => {
  const { db, call } = await setup()
  await withWeb({ teaser: TEASER, here: FULL, 'www.here': FULL }, async web => {
    await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: [web.feed('here')] })
    const { body } = await call('POST', '/api/discover/admin/validate', {
      urls: [web.feed('teaser'), web.feed('www.here'), web.feed('here')]
    })
    const by = Object.fromEntries(body.map(result => [result.url, result]))
    t.is(by[web.feed('teaser')].status, 'truncated')
    t.is(by[web.feed('www.here')].status, 'valid')
    t.is(by[web.feed('www.here')].duplicateOf, web.feed('here'))
    t.is(by[web.feed('here')].status, 'duplicate')
  })
})

// the public suggest box

test('submit: a good feed lands in pending with its stats', async t => {
  const { db, call } = await setup()
  await withWeb({ fresh: FULL }, async web => {
    t.ok((await call('POST', '/api/discover/submit', { url: web.feed('fresh') }, null)).body.ok)
    const [pending] = await getPending(db)
    t.is(pending.url, web.feed('fresh'))
    t.ok(pending.stats.fullText)
  })
})

test('submit: excerpts and a blog already here are dropped without a word', async t => {
  const { db, call } = await setup()
  await withWeb({ teaser: TEASER, 'www.here': FULL }, async web => {
    await saveSourceData(db, web.feed('here'), { posts: [] })
    t.ok((await call('POST', '/api/discover/submit', { url: web.feed('teaser') }, null)).body.ok)
    t.ok((await call('POST', '/api/discover/submit', { url: web.feed('www.here') }, null)).body.ok)
    t.is((await getPending(db)).length, 0)
    t.is(web.hitsFor('www.here').length, 0)
  })
})

test('submit: a dismissed domain still gets through - a human typed it in', async t => {
  const { db, call } = await setup()
  db.sqlite.exec("INSERT INTO dismissed_domains (domain) VALUES ('fresh.localhost')")
  await withWeb({ fresh: FULL }, async web => {
    await call('POST', '/api/discover/submit', { url: web.feed('fresh') }, null)
    t.is((await getPending(db)).length, 1)
  })
})

test('submit: a blocked domain never does', async t => {
  const { db, call } = await setup()
  db.sqlite.exec("INSERT INTO blocked (domain) VALUES ('fresh.localhost')")
  await withWeb({ fresh: FULL }, async web => {
    await call('POST', '/api/discover/submit', { url: web.feed('fresh') }, null)
    t.is((await getPending(db)).length, 0)
    t.is(web.hits.length, 0)
  })
})

// approving from pending

test('approve: the feed is fetched right away, not left for the cron', async t => {
  const { db, call } = await setup()
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: [] })
  await withWeb({ new: FULL }, async web => {
    await savePending(db, [{ url: web.feed('new'), title: 'new' }])
    t.ok((await call('POST', '/api/discover/admin/approve', { url: web.feed('new'), playlistId: 'p1' })).body.ok)
    const feed = await getFeed(db, 'p1')
    t.deepEqual(feed.sources, [web.feed('new')])
    t.is(feed.previewPosts.length, 1)
    t.ok(rows(db, 'SELECT last_fetched FROM sources WHERE url = ?', web.feed('new'))[0].last_fetched)
    t.is((await getPending(db)).length, 0)
  })
})

test('approve: with no playlist it refuses and the feed stays pending', async t => {
  const { db, call } = await setup()
  await savePending(db, [{ url: 'https://new.test/feed', title: 'new' }])
  const res = await call('POST', '/api/discover/admin/approve', { url: 'https://new.test/feed', playlistId: null })
  t.is(res.status, 400)
  t.is((await getPending(db)).length, 1)
})

// trailing slashes

test('a feed curate found as /feed/ is stored, fetched, refreshed and removed under one url', async t => {
  const { db, call } = await setup()
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: [] })
  await withWeb({ slash: FULL }, async web => {
    const feed = web.feed('slash')
    await saveCandidates(db, [cand('slash.localhost', { feedUrl: `${feed}/` })])
    await call('POST', '/api/discover/admin/curate/approve', { domain: 'slash.localhost', feedUrl: `${feed}/` })
    t.is((await getPending(db))[0].url, feed)

    await call('POST', '/api/discover/admin/approve', { url: feed, playlistId: 'p1' })
    t.deepEqual((await getFeed(db, 'p1')).sources, [feed])
    t.deepEqual(rows(db, 'SELECT url FROM sources').map(row => row.url), [feed])

    // refresh with the slash, the way the page might send it - same row
    await call('POST', '/api/discover/admin/source/refresh', { url: `${feed}/` })
    t.is(rows(db, 'SELECT url FROM sources').length, 1)

    await call('DELETE', '/api/discover/admin/p1/sources', { url: `${feed}/` })
    t.deepEqual((await getFeed(db, 'p1')).sources, [])
  })
})

test('saveFeed never stores a trailing slash, and two spellings of one feed collapse', async t => {
  const { db } = await setup()
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: ['https://a.test/feed/', 'https://a.test/feed', ' https://b.test/rss// '] })
  t.deepEqual((await getFeed(db, 'p1')).sources.sort(), ['https://a.test/feed', 'https://b.test/rss'])
})

// mentions moved to blogroll: discover reads, it doesn't harvest links

test('list: the public list carries no mention counts', async t => {
  const { call } = await setup()
  const { status, body } = await call('GET', '/api/discover', null, null)
  t.is(status, 200)
  t.falsy('mentionCounts' in body)
})

test('rebuild candidates: finds candidates and writes no mentions', async t => {
  const { db, call } = await setup()
  await saveSourceData(db, 'https://a.test/feed', { posts: [{ url: 'https://a.test/1', title: 'one', content: '<p><a href="https://bob.test/x">x</a></p>' }] })
  await saveSourceData(db, 'https://bob.test/feed', { posts: [] })
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'one', sources: ['https://a.test/feed', 'https://bob.test/feed'] })
  const { status, body } = await call('POST', '/api/discover/admin/rebuild-candidates')
  t.is(status, 200)
  t.ok(body.ok)
  t.is(rows(db, 'SELECT * FROM mentions').length, 0)
})
