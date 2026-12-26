// Verifies the cron's write paths only touch rows that actually changed.
import { unit as test } from '../testpup.js'
import { makeDb, rows } from '../helpers/db.js'
import { savePostTags } from '../../worker/db-search.js'
import { saveFeed } from '../../worker/db-feeds.js'
import { saveCandidates, getCandidates, savePending, getPending } from '../../worker/db-moderation.js'

const posts = (spec) => spec.map(([url, tags, date]) => ({ url, tags, date }))

test('savePostTags: first write inserts, identical re-run writes nothing', async t => {
  const db = makeDb()
  const fetched = posts([['https://a.test/1', ['x', 'y'], '2026-10-01'], ['https://a.test/2', ['x'], '2026-10-02']])
  await savePostTags(db, 'https://a.test/feed', fetched)
  t.is(rows(db, 'SELECT * FROM post_tags').length, 3)

  db.changes = 0
  await savePostTags(db, 'https://a.test/feed', fetched)
  t.is(db.changes, 0)
})

test('savePostTags: removed tags are deleted, new ones added, others untouched', async t => {
  const db = makeDb()
  await savePostTags(db, 'https://a.test/feed', posts([['https://a.test/1', ['x', 'y'], '2026-10-01']]))
  db.changes = 0
  await savePostTags(db, 'https://a.test/feed', posts([['https://a.test/1', ['x', 'z'], '2026-10-01']]))
  t.is(db.changes, 2) // delete y + insert z, x untouched
  t.deepEqual(rows(db, 'SELECT tag FROM post_tags ORDER BY tag').map(row => row.tag), ['x', 'z'])
})

test('savePostTags: a post that vanishes from the feed loses its tags; other sources are untouched', async t => {
  const db = makeDb()
  await savePostTags(db, 'https://b.test/feed', posts([['https://b.test/1', ['keep'], '2026-10-01']]))
  await savePostTags(db, 'https://a.test/feed', posts([['https://a.test/1', ['x'], '2026-10-01']]))
  await savePostTags(db, 'https://a.test/feed', [])
  t.deepEqual(rows(db, 'SELECT source_url FROM post_tags').map(row => row.source_url), ['https://b.test/feed'])
})

const feed = (extra = {}) => ({
  id: 'f1',
  title: 'Cool',
  description: 'd',
  tags: ['a'],
  sources: ['https://a.test/feed', 'https://b.test/feed'],
  previewPosts: [],
  ...extra
})

test('saveFeed: default call syncs sources and the search index', async t => {
  const db = makeDb()
  await saveFeed(db, feed())
  t.is(rows(db, 'SELECT * FROM feed_sources').length, 2)
  t.is(rows(db, "SELECT * FROM feeds_fts WHERE feed_id = 'f1'").length, 1)
})

test('saveFeed: syncChildren false updates the feed row only', async t => {
  const db = makeDb()
  await saveFeed(db, feed())
  db.changes = 0
  await saveFeed(db, feed({ previewPosts: [{ title: 'new post' }], lastUpdated: '2026-10-18T00:00:00Z' }), { syncChildren: false })
  t.is(db.changes, 1)
  t.ok(rows(db, "SELECT preview_posts FROM feeds WHERE id = 'f1'")[0].preview_posts.includes('new post'))
  t.is(rows(db, 'SELECT * FROM feed_sources').length, 2)
  t.is(rows(db, "SELECT * FROM feeds_fts WHERE feed_id = 'f1'").length, 1)
})

test('saveCandidates: stats and the reject reason survive the round trip, a re-save writes nothing', async t => {
  const db = makeDb()
  const list = [
    { domain: 'good.blog', score: 1, sources: ['a.com'], firstSeen: '2026-11-19', probedAt: '2026-11-19', feedUrl: 'https://good.blog/feed', stats: { posts: 4, linksBack: ['a.com'] }, rejected: null },
    { domain: 'teaser.com', score: 2, sources: ['a.com', 'b.com'], firstSeen: '2026-11-19', probedAt: '2026-11-19', feedUrl: 'https://teaser.com/feed', stats: { posts: 4 }, rejected: 'truncated' }
  ]
  await saveCandidates(db, list)
  const got = await getCandidates(db)
  t.deepEqual(got.find(candidate => candidate.domain === 'good.blog').stats.linksBack, ['a.com'])
  t.is(got.find(candidate => candidate.domain === 'teaser.com').rejected, 'truncated')

  db.changes = 0
  await saveCandidates(db, got)
  t.is(db.changes, 0)
})

test('savePending: stats ride along on a pending row', async t => {
  const db = makeDb()
  await savePending(db, [{ url: 'https://x.blog/feed', title: 'x', stats: { posts: 3, fullText: true } }, { url: 'https://y.blog/feed', title: 'y' }])
  const got = await getPending(db)
  t.is(got.find(waiting => waiting.url === 'https://x.blog/feed').stats.fullText, true)
  t.is(got.find(waiting => waiting.url === 'https://y.blog/feed').stats, null)
})
