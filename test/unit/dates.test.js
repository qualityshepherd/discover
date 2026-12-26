import { unit as test } from '../testpup.js'
import { makeDb } from '../helpers/db.js'
import { parseFeed } from '../../worker/feedParser.js'
import { saveSourceData } from '../../worker/db-sources.js'
import { savePostTags, getPostsByTag, searchSources } from '../../worker/db-search.js'
import { handleNew } from '../../worker/discover.js'

// rss sends RFC822 (Sat, 28 Nov ...), atom sends ISO. stored as-is, they
// sorted by weekday letter and every RFC822 date beat an ISO cutoff

const DAY = 86400000
const ago = (days) => new Date(Date.now() - days * DAY)

const rss = (items, host = 'rss.test') => `<?xml version="1.0"?><rss version="2.0"><channel><title>Blog</title>
${items.map(([slug, date]) => `<item><title>${slug}</title><link>https://${host}/${slug}</link>
<pubDate>${date}</pubDate><category>music</category><description>hi</description></item>`).join('')}
</channel></rss>`

const atom = (entries) => `<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Atom</title>
${entries.map(([slug, date]) => `<entry><title>${slug}</title><link href="https://atom.test/${slug}"/>
<published>${date}</published><category term="music"/><content>hi</content></entry>`).join('')}
</feed>`

// parser

const dateOf = (xml) => parseFeed(xml, { url: 'https://x.test/feed' })[0].date

test('parseFeed: rss pubDate is stored as ISO', t => {
  t.is(dateOf(rss([['a', 'Tue, 02 Jan 2024 00:00:00 GMT']])), '2024-01-02T00:00:00.000Z')
})

test('parseFeed: rss numeric offset converts to UTC', t => {
  t.is(dateOf(rss([['a', 'Tue, 02 Jan 2024 10:00:00 +0200']])), '2024-01-02T08:00:00.000Z')
})

test('parseFeed: atom offset converts to UTC', t => {
  t.is(dateOf(atom([['a', '2024-01-02T10:00:00+02:00']])), '2024-01-02T08:00:00.000Z')
})

test('parseFeed: unparseable date becomes empty', t => {
  t.is(dateOf(rss([['a', 'sometime last week']])), '')
})

// stored and queried, real sqlite

const seed = async () => {
  const db = makeDb()
  db.sqlite.prepare('INSERT INTO feeds (id, title, slug, tags) VALUES (?, ?, ?, ?)').run('p1', 'List', 'list', '["music"]')
  const store = async (url, xml) => {
    const posts = parseFeed(xml, { url })
    db.sqlite.prepare('INSERT INTO feed_sources (feed_id, source_url) VALUES (?, ?)').run('p1', url)
    await saveSourceData(db, url, { posts, title: url })
    await savePostTags(db, url, posts)
  }
  // six days in a row covers weekdays whose letters sort out of time order
  await store('https://rss.test/feed', rss([1, 2, 3, 4, 5, 6].map(days => [`d${days}`, ago(days).toUTCString()])))
  await store('https://atom.test/feed', atom([['fresh', ago(0.5).toISOString()]]))
  await store('https://old.test/feed', rss([['stale', ago(60).toUTCString()]], 'old.test'))
  return db
}

const byTime = (posts) => [...posts].sort((a, b) => new Date(b.date) - new Date(a.date)).map(post => post.url)

test('getPostsByTag: newest first across rss and atom', async t => {
  const db = await seed()
  const posts = await getPostsByTag(db, 'music')
  t.is(posts[0].url, 'https://atom.test/fresh')
  t.deepEqual(posts.map(post => post.url), byTime(posts))
})

test('handleNew: rss posts older than 30 days are left out', async t => {
  const db = await seed()
  const res = await handleNew(db, new URL('https://discover.test/api/discover/new?limit=100'))
  const urls = (await res.json()).posts.map(post => post.url)
  t.ok(urls.includes('https://rss.test/d6'))
  t.ok(!urls.includes('https://old.test/stale'))
})

test('searchSources: freshest source first', async t => {
  const db = await seed()
  const results = await searchSources(db, { query: 'test' })
  t.ok(JSON.stringify(results[0]).includes('atom.test'))
  t.ok(JSON.stringify(results.at(-1)).includes('old.test'))
})
