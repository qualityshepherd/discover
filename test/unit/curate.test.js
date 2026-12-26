// Curate on a real database, probing real blogs on a local web. A link to
// http://name.localhost:port/ is a blog the probe really visits; a blog the
// web doesn't have answers 404, which is a probe that finds no feed.
import { unit as test } from '../testpup.js'
import { makeDb } from '../helpers/db.js'
import { makeWeb } from '../helpers/web.js'
import { DAY, makePost, makeFreshData } from '../helpers/feeds.js'
import { buildCurateCandidates, maybeBuildCurateCandidates, PROBES_PER_RUN, findFeedLink, probeFeedUrl } from '../../worker/curate.js'
import { getCandidates, saveCandidates, addDismissedDomain, saveBlocked, savePending } from '../../worker/db-moderation.js'

// full posts, a few a month, recent: passes every check
const goodPosts = (more = {}) => [0, 1, 2, 3].map(i => ({
  text: `<p>${'word '.repeat(160)}</p>`,
  date: new Date(Date.now() - (1 + i * 10) * DAY).toUTCString(),
  ...more
}))
const GOOD = { posts: goodPosts() }
const TEASER = { truncated: true, posts: goodPosts() }

const host = name => `${name}.localhost`

// a real database with some starting state
const seedDb = async ({ candidates = [], dismissed = [], blocked = [] } = {}) => {
  const db = makeDb()
  await saveCandidates(db, candidates)
  for (const domain of dismissed) await addDismissedDomain(db, domain)
  if (blocked.length) await saveBlocked(db, blocked)
  db.changes = 0
  return db
}

// a local web for one test, closed when it's done
const withWeb = async (blogs, fn) => {
  const web = await makeWeb(blogs)
  try { await fn(web) } finally { await web.close() }
}

// the blogs a run visited, in the order their homepages were asked for
const visited = web => [...new Set(web.hits.filter(hit => /^[^/]+\/$/.test(hit)).map(hit => hit.split('.localhost')[0]))]

// two curated blogs link to one blog
const twoVotes = link => makeFreshData([
  ['https://a.com/feed', [link]],
  ['https://b.com/feed', [link]]
])

// links to sites that are skipped, known or out: nothing gets visited

test('buildCurateCandidates: does nothing with empty freshData', async t => {
  const db = await seedDb()
  await buildCurateCandidates(db, [], new Map())
  t.is((await getCandidates(db)).length, 0)
})

test('buildCurateCandidates: skips domains already in sourceUrls', async t => {
  const db = await seedDb()
  const freshData = makeFreshData([['https://source.com/feed', ['https://known.com/some-post']]])
  await buildCurateCandidates(db, ['https://known.com/feed'], freshData)
  t.falsy((await getCandidates(db)).find(candidate => candidate.domain === 'known.com'))
})

test('buildCurateCandidates: skips dismissed domains', async t => {
  const db = await seedDb({ dismissed: ['dismissed.com'] })
  await buildCurateCandidates(db, [], makeFreshData([['https://source.com/feed', ['https://dismissed.com/post']]]))
  t.falsy((await getCandidates(db)).find(candidate => candidate.domain === 'dismissed.com'))
})

test('buildCurateCandidates: skips video domains', async t => {
  const db = await seedDb()
  await buildCurateCandidates(db, [], makeFreshData([['https://source.com/feed', ['https://youtube.com/watch?v=123']]]))
  t.falsy((await getCandidates(db)).find(candidate => candidate.domain === 'youtube.com'))
})

test('buildCurateCandidates: skips social/noise domains', async t => {
  const db = await seedDb()
  await buildCurateCandidates(db, [], makeFreshData([['https://source.com/feed', ['https://twitter.com/user', 'https://reddit.com/r/foo']]]))
  t.falsy((await getCandidates(db)).find(candidate => candidate.domain === 'twitter.com' || candidate.domain === 'reddit.com'))
})

test('buildCurateCandidates: skips self-links', async t => {
  const db = await seedDb()
  await buildCurateCandidates(db, [], makeFreshData([['https://source.com/feed', ['https://source.com/other-post']]]))
  t.falsy((await getCandidates(db)).find(candidate => candidate.domain === 'source.com'))
})

test('buildCurateCandidates: the bare domain of a curated subdomain is the same blog', async t => {
  const db = await seedDb()
  const freshData = makeFreshData([['https://a.com/feed', ['https://sebasmonia.com/x', 'https://blog.rachel.uk/y']]])
  await buildCurateCandidates(db, ['https://a.com/feed', 'https://site.sebasmonia.com/feed.xml', 'https://rachel.uk/feed'], freshData)
  t.deepEqual(await getCandidates(db), [])
})

test('buildCurateCandidates: a feed waiting in pending is not a candidate', async t => {
  const db = await seedDb()
  await savePending(db, [{ url: 'https://waiting.com/feed', title: 'waiting.com', submittedAt: '2026-11-28' }])
  await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', ['https://waiting.com/x']]]))
  t.deepEqual(await getCandidates(db), [])
})

test('buildCurateCandidates: blocked domains never become candidates', async t => {
  const db = await seedDb({ blocked: ['spam.com'] })
  await buildCurateCandidates(db, [], twoVotes('https://sub.spam.com/post'))
  t.is((await getCandidates(db)).length, 0)
})

// probing

test('buildCurateCandidates: a blog with a feed goes to candidates, found where the link pointed', async t => {
  await withWeb({ newblog: GOOD }, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([['https://source.com/feed', [web.post('newblog', 'x')]]]))
    const entry = (await getCandidates(db)).find(candidate => candidate.domain === host('newblog'))
    t.is(entry.feedUrl, web.feed('newblog'))
    t.is(entry.rejected, null)
  })
})

test('buildCurateCandidates: scores by source diversity', async t => {
  await withWeb({ target: GOOD }, async web => {
    const db = await seedDb()
    const freshData = makeFreshData([
      ['https://a.com/feed', [web.post('target', 'x')]],
      ['https://b.com/feed', [web.post('target', 'x')]],
      ['https://c.com/feed', [web.post('target', 'x')]]
    ])
    await buildCurateCandidates(db, [], freshData)
    const entry = (await getCandidates(db)).find(candidate => candidate.domain === host('target'))
    t.is(entry.score, 3)
    t.is(entry.sources.length, 3)
  })
})

test('buildCurateCandidates: limits new probes per run', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    const names = Array.from({ length: PROBES_PER_RUN + 2 }, (_, i) => `blog${i}`)
    await buildCurateCandidates(db, [], makeFreshData(names.map(name => [`https://src-${name}.com/feed`, [web.post(name, 'x')]])))
    t.is((await getCandidates(db)).length, PROBES_PER_RUN)
    t.is(visited(web).length, PROBES_PER_RUN)
  })
})

test('buildCurateCandidates: updates score for existing candidate', async t => {
  await withWeb({}, async web => {
    const db = await seedDb({
      candidates: [{ domain: host('known'), feedUrl: web.feed('known'), score: 1, sources: ['old.com'], stats: { posts: 3 } }]
    })
    await buildCurateCandidates(db, [], makeFreshData([
      ['https://new1.com/feed', [web.post('known', 'x')]],
      ['https://new2.com/feed', [web.post('known', 'x')]]
    ]))
    // old.com from an earlier scan plus new1 and new2 now - votes add up
    t.is((await getCandidates(db)).find(candidate => candidate.domain === host('known')).score, 3)
    t.is(web.hits.length, 0)
  })
})

test('buildCurateCandidates: a failed probe is remembered, so the next domain gets a turn', async t => {
  await withWeb({ delta: GOOD }, async web => {
    const db = await seedDb()
    const freshData = makeFreshData(['alpha', 'beta', 'gamma', 'delta'].flatMap(name => [
      [`https://src1-${name}.com/feed`, [web.post(name, 'x')]],
      [`https://src2-${name}.com/feed`, [web.post(name, 'y')]]
    ]))
    await buildCurateCandidates(db, [], freshData)
    await buildCurateCandidates(db, [], freshData)
    // first run burns 3 domains, second run reaches the 4th
    t.is(visited(web).length, 4)
    const found = (await getCandidates(db)).filter(candidate => candidate.feedUrl)
    t.deepEqual(found.map(candidate => candidate.domain), [host('delta')])
  })
})

test('buildCurateCandidates: failed probes retry after a month', async t => {
  await withWeb({ late: GOOD }, async web => {
    const old = new Date(Date.now() - 31 * DAY).toISOString()
    const db = await seedDb({ candidates: [{ domain: host('late'), score: 2, sources: [], probedAt: old, feedUrl: null }] })
    await buildCurateCandidates(db, [], twoVotes(web.post('late', 'x')))
    t.is((await getCandidates(db)).find(candidate => candidate.domain === host('late')).feedUrl, web.feed('late'))
  })
})

test('saveCandidates: a run that changes nothing writes nothing', async t => {
  await withWeb({ quiet: GOOD }, async web => {
    const db = await seedDb()
    const freshData = twoVotes(web.post('quiet', 'x'))
    await buildCurateCandidates(db, [], freshData)
    const before = db.changes
    await buildCurateCandidates(db, [], freshData)
    t.is(db.changes, before)
  })
})

test('buildCurateCandidates: votes add up across scans that never overlap', async t => {
  await withWeb({ quiet: GOOD }, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', [web.post('quiet', 'x')]]]))
    await buildCurateCandidates(db, [], makeFreshData([['https://b.com/feed', [web.post('quiet', 'x')]]]))
    t.is((await getCandidates(db)).find(candidate => candidate.domain === host('quiet')).score, 2)
  })
})

test('maybeBuildCurateCandidates: runs at most once a day', async t => {
  await withWeb({ quiet: GOOD }, async web => {
    const db = makeDb()
    const fresh = makeFreshData([['https://a.com/feed', [web.post('quiet', 'x')]]])
    const now = Date.UTC(2026, 10, 18)
    t.is(await maybeBuildCurateCandidates(db, ['https://a.com/feed', 'https://b.com/feed'], fresh, 'x', now), true)
    t.is(await maybeBuildCurateCandidates(db, [], fresh, 'x', now + 3600000), false)
    t.is(await maybeBuildCurateCandidates(db, [], fresh, 'x', now + DAY), true)
  })
})

test('buildCurateCandidates: one blog with two curated feeds is one vote', async t => {
  await withWeb({ quiet: GOOD }, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([
      ['https://manu.com/feed', [web.post('quiet', 'x')]],
      ['https://manu.com/podcast.xml', [web.post('quiet', 'x')]]
    ]))
    t.is((await getCandidates(db)).find(candidate => candidate.domain === host('quiet')).score, 1)
  })
})

test('buildCurateCandidates: blocking an existing candidate drops it', async t => {
  await withWeb({}, async web => {
    const db = await seedDb({
      blocked: ['gone.com'],
      candidates: [{ domain: 'gone.com', score: 2, sources: [], feedUrl: 'https://gone.com/feed' }]
    })
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', [web.post('other', 'x')]]]))
    t.ok(!(await getCandidates(db)).find(candidate => candidate.domain === 'gone.com'))
  })
})

test('buildCurateCandidates: mailto and other non-web links are not votes', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([
      ['https://a.com/feed', ['mailto:me@a.com', 'tel:555', web.post('real', 'x')]],
      ['https://b.com/feed', ['mailto:you@b.com', web.post('real', 'x')]]
    ]))
    t.deepEqual(visited(web), ['real'])
  })
})

// the skip list is exact: substack.com is out, a blog under it is not
test('buildCurateCandidates: platform roots are skipped, blogs on them are not', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([
      ['https://a.com/feed', ['https://substack.com/x', 'https://medium.com/@x', web.post('someone.substack.com', 'y')]],
      ['https://b.com/feed', ['https://substack.com/x', web.post('someone.substack.com', 'z')]]
    ]))
    t.deepEqual(visited(web), ['someone.substack.com'])
  })
})

test('buildCurateCandidates: stored rows that are now skip-listed get cleaned out', async t => {
  await withWeb({}, async web => {
    const recent = new Date().toISOString()
    const db = await seedDb({
      candidates: [
        { domain: '', score: 26, sources: [], probedAt: recent, feedUrl: null },
        { domain: 'medium.com', score: 13, sources: [], probedAt: recent, feedUrl: null }
      ]
    })
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', [web.post('other', 'x')]]]))
    const left = (await getCandidates(db)).map(candidate => candidate.domain)
    t.ok(!left.includes(''))
    t.ok(!left.includes('medium.com'))
  })
})

test('buildCurateCandidates: blogs sharing a feed host are separate votes', async t => {
  await withWeb({ quiet: GOOD }, async web => {
    const db = await seedDb()
    const freshData = new Map([
      ['https://feeds.feedburner.com/one', { siteUrl: 'https://one.blog/', posts: [makePost([web.post('quiet', 'a')])] }],
      ['https://feeds.feedburner.com/two', { siteUrl: 'https://two.blog/', posts: [makePost([web.post('quiet', 'b')])] }]
    ])
    await buildCurateCandidates(db, [...freshData.keys()], freshData)
    const entry = (await getCandidates(db)).find(candidate => candidate.domain === host('quiet'))
    t.is(entry.score, 2)
    t.is(entry.sources.sort().join(), 'one.blog,two.blog')
  })
})

test('buildCurateCandidates: a curated blog on a feed host is not a candidate for itself', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    const freshData = new Map([
      ['https://feedpress.me/mine', { siteUrl: 'https://mine.blog/', posts: [makePost([web.post('other', 'x')])] }],
      ['https://a.com/feed', { posts: [makePost(['https://mine.blog/post'])] }],
      ['https://b.com/feed', { posts: [makePost(['https://mine.blog/post'])] }]
    ])
    await buildCurateCandidates(db, [...freshData.keys()], freshData)
    t.ok(!(await getCandidates(db)).find(candidate => candidate.domain === 'mine.blog'))
  })
})

test('buildCurateCandidates: fewest votes get probed first', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], makeFreshData([
      ['https://a.com/feed', [web.post('mag', '1'), web.post('friend', '1')]],
      ['https://b.com/feed', [web.post('mag', '2')]],
      ['https://c.com/feed', [web.post('mag', '3')]]
    ]), 'x', Math.random, { probes: 1 })
    t.deepEqual(visited(web), ['friend'])
  })
})

test('buildCurateCandidates: ties are shuffled, not probed in scan order', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    const freshData = makeFreshData([['https://a.com/feed', ['first', 'second', 'third'].map(name => web.post(name, '1'))]])
    await buildCurateCandidates(db, [], freshData, 'x', () => 0, { probes: 1 })
    t.is(visited(web).length, 1)
    t.not(visited(web)[0], 'first')
  })
})

test('buildCurateCandidates: a machine no is kept with its reason, not dropped', async t => {
  await withWeb({ teaser: TEASER }, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, [], twoVotes(web.post('teaser', 'x')))
    const entry = (await getCandidates(db)).find(candidate => candidate.domain === host('teaser'))
    t.is(entry.rejected, 'truncated')
    t.is(entry.feedUrl, web.feed('teaser'))
  })
})

test('buildCurateCandidates: a machine no is rechecked after 90 days, not before', async t => {
  await withWeb({ teaser: GOOD }, async web => {
    const at = days => new Date(Date.now() - days * DAY).toISOString()
    const row = days => ({ domain: host('teaser'), score: 2, sources: ['a.com', 'b.com'], probedAt: at(days), feedUrl: web.feed('teaser'), stats: { posts: 4 }, rejected: 'truncated' })

    await buildCurateCandidates(await seedDb({ candidates: [row(60)] }), [], twoVotes(web.post('teaser', 'x')))
    t.is(web.hits.length, 0)

    const db = await seedDb({ candidates: [row(91)] })
    await buildCurateCandidates(db, [], twoVotes(web.post('teaser', 'x')))
    t.deepEqual(visited(web), ['teaser'])
    t.is((await getCandidates(db))[0].rejected, null)
  })
})

test('buildCurateCandidates: link-backs are counted against discover blogs', async t => {
  await withWeb({ neighbor: { posts: goodPosts({ links: ['https://a.com/x'] }) } }, async web => {
    const db = await seedDb()
    await buildCurateCandidates(db, ['https://a.com/feed', 'https://b.com/feed'], twoVotes(web.post('neighbor', 'x')))
    t.deepEqual((await getCandidates(db))[0].stats.linksBack, ['a.com'])
  })
})

test('buildCurateCandidates: the rebuild button takes a bigger bite', async t => {
  const names = Array.from({ length: 12 }, (_, i) => `blog${i}`)
  await withWeb(Object.fromEntries(names.map(name => [name, GOOD])), async web => {
    const db = await seedDb()
    const freshData = makeFreshData([['https://a.com/feed', names.map(name => web.post(name, 'p'))]])
    const res = await buildCurateCandidates(db, [], freshData, 'x', Math.random, { probes: 10 })
    t.is(res.probed, 10)
    t.is(res.passed, 10)
    t.is((await getCandidates(db)).length, 10)
  })
})

test('buildCurateCandidates: nothing is capped away', async t => {
  await withWeb({}, async web => {
    const db = await seedDb()
    const names = Array.from({ length: 160 }, (_, i) => `blog${i}`)
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', names.map(name => web.post(name, 'p'))]]), 'x', Math.random, { probes: 160 })
    t.is((await getCandidates(db)).length, 160)
  })
})

// rachel.onyx-sites.io is rachel.uk, and the feed it hands back says so
test('buildCurateCandidates: an alias host whose feed is a curated blog is a no, not a suggestion', async t => {
  await withWeb({ rachel: GOOD }, async web => {
    web.blogs.alias = { pages: { '/': ['text/html', `<link rel="alternate" type="application/rss+xml" href="${web.feed('rachel')}">`] } }
    const db = await seedDb()
    await buildCurateCandidates(db, ['https://a.com/feed', web.feed('rachel')], makeFreshData([['https://a.com/feed', [web.post('alias', 'x')]]]))
    const [candidate] = await getCandidates(db)
    t.is(candidate.domain, host('alias'))
    t.is(candidate.rejected, `same blog as ${host('rachel')}`)
  })
})

// the probe is the slow part; dismiss or approve while it runs, like the
// admin page does. the new blog's feed does it the moment it's read
const whileProbing = sideEffect => ({
  get posts () { sideEffect(); return goodPosts() }
})

test('buildCurateCandidates: dismissing during a rebuild sticks', async t => {
  await withWeb({}, async web => {
    const db = await seedDb({ candidates: [{ domain: host('meh'), feedUrl: web.feed('meh'), score: 1, sources: ['a.com'], stats: { posts: 4 } }] })
    web.blogs.new = whileProbing(() => { saveCandidates(db, []); addDismissedDomain(db, host('meh')) })
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', [web.post('meh', 'x'), web.post('new', 'y')]]]))
    t.deepEqual((await getCandidates(db)).map(candidate => candidate.domain), [host('new')])
  })
})

test('buildCurateCandidates: approving during a rebuild sticks', async t => {
  await withWeb({}, async web => {
    const db = await seedDb({ candidates: [{ domain: host('yes'), feedUrl: web.feed('yes'), score: 1, sources: ['a.com'], stats: { posts: 4 } }] })
    web.blogs.new = whileProbing(() => { saveCandidates(db, []) })
    await buildCurateCandidates(db, [], makeFreshData([['https://a.com/feed', [web.post('yes', 'x'), web.post('new', 'y')]]]))
    t.deepEqual((await getCandidates(db)).map(candidate => candidate.domain), [host('new')])
  })
})

// finding the feed

test('findFeedLink: attribute order does not matter', t => {
  const base = 'https://site.com/'
  t.is(findFeedLink('<link rel="alternate" type="application/rss+xml" href="/feed.xml">', base), 'https://site.com/feed.xml')
  t.is(findFeedLink('<link href="/atom" rel="alternate" type="application/atom+xml">', base), 'https://site.com/atom')
  t.is(findFeedLink('<link href="https://feeds.example.com/x?a=1&amp;b=2" type="application/rss+xml">', base), 'https://feeds.example.com/x?a=1&b=2')
  t.is(findFeedLink('<link rel="stylesheet" href="/s.css">', base), null)
})

const site = (web, name) => web.home(name).replace(/\/$/, '')

test('probeFeedUrl: a guessed path that says xml but is not a feed is rejected', async t => {
  await withWeb({
    app: { pages: { '/': ['text/html', '<html>no feed links</html>'], '/atom.xml': ['application/xhtml+xml', '<html>sign in to continue</html>'] } }
  }, async web => {
    t.is(await probeFeedUrl(site(web, 'app'), 'x'), null)
  })
})

test('probeFeedUrl: a declared feed is used once its body checks out', async t => {
  await withWeb({
    blog: { pages: { '/': ['text/html', '<link href="/posts.xml" type="application/rss+xml">'], '/posts.xml': ['application/rss+xml', '<?xml version="1.0"?><rss version="2.0"><channel>'] } }
  }, async web => {
    t.is(await probeFeedUrl(site(web, 'blog'), 'x'), `${site(web, 'blog')}/posts.xml`)
  })
})

test('probeFeedUrl: falls back to a guessed path that really is a feed', async t => {
  await withWeb({
    quiet: { pages: { '/': ['text/html', '<html></html>'], '/index.xml': ['text/xml', '<feed xmlns="http://www.w3.org/2005/Atom">'] } }
  }, async web => {
    t.is(await probeFeedUrl(site(web, 'quiet'), 'x'), `${site(web, 'quiet')}/index.xml`)
  })
})

test('probeFeedUrl: hands back the homepage it already read', async t => {
  await withWeb({
    blog: { pages: { '/': ['text/html', '<meta name="robots" content="noai"><link href="/feed.xml" type="application/rss+xml">'], '/feed.xml': ['application/rss+xml', '<rss version="2.0"><channel>'] } }
  }, async web => {
    const seen = {}
    t.is(await probeFeedUrl(site(web, 'blog'), 'x', seen), `${site(web, 'blog')}/feed.xml`)
    t.ok(seen.html.includes('noai'))
  })
})
