import { unit as test } from '../testpup.js'
import { createServer } from 'node:http'
import { makeDb, rows } from '../helpers/db.js'
import { makeWeb } from '../helpers/web.js'
import { saveSourceData, getSourceData } from '../../worker/db-sources.js'
import { computeFrequency, readLimitedText, feedInfo, trimPosts, fetchSource, fetchAndSaveSource, findImage } from '../../worker/fetch-source.js'

// computeFrequency

const daysAgo = (days) => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString()

test('computeFrequency: no posts returns null', t => {
  t.is(computeFrequency([]), null)
  t.is(computeFrequency(null), null)
})

test('computeFrequency: all posts older than 90 days returns inactive', t => {
  const posts = Array.from({ length: 5 }, () => ({ date: daysAgo(100) }))
  t.is(computeFrequency(posts), 'inactive')
})

test('computeFrequency: 2-7 posts in 90 days returns monthly', t => {
  const posts = Array.from({ length: 3 }, () => ({ date: daysAgo(15) }))
  t.is(computeFrequency(posts), 'monthly')
})

test('computeFrequency: 1 post in 90 days returns inactive', t => {
  const posts = [{ date: daysAgo(15) }]
  t.is(computeFrequency(posts), 'inactive')
})

test('computeFrequency: posts with no date are ignored', t => {
  const posts = [{ date: null }, { date: '' }, { date: daysAgo(5) }, { date: daysAgo(10) }]
  t.is(computeFrequency(posts), 'monthly')
})

test('computeFrequency: exactly 20 posts returns daily', t => {
  const posts = Array.from({ length: 20 }, () => ({ date: daysAgo(1) }))
  t.is(computeFrequency(posts), 'daily')
})

test('computeFrequency: exactly 8 posts returns weekly', t => {
  const posts = Array.from({ length: 8 }, () => ({ date: daysAgo(1) }))
  t.is(computeFrequency(posts), 'weekly')
})

// readLimitedText — enforces fetchSource's response-size cap by counting
// streamed bytes, not trusting Content-Length.
const streamOf = (chunks) => new Response(new ReadableStream({
  start (controller) {
    for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk))
    controller.close()
  }
}))

test('readLimitedText: returns full text under the limit', async t => {
  t.is(await readLimitedText(streamOf(['hello ', 'world']), 1000), 'hello world')
})

test('readLimitedText: exact boundary is not rejected', async t => {
  t.is(await readLimitedText(streamOf(['abcde']), 5), 'abcde')
})

test('readLimitedText: returns null when the stream exceeds the byte limit', async t => {
  t.is(await readLimitedText(streamOf(['a'.repeat(50)]), 10), null)
})

test('feedInfo: language and generator from the channel, not the items', t => {
  t.deepEqual(feedInfo('<rss><channel><language>en-us</language><generator><![CDATA[Substack]]></generator><item><language>de</language></item>'),
    { language: 'en-us', generator: 'Substack' })
  t.deepEqual(feedInfo('<feed xmlns="http://www.w3.org/2005/Atom" xml:lang="fr"><generator uri="https://gohugo.io/">Hugo</generator><entry>'),
    { language: 'fr', generator: 'Hugo' })
  t.deepEqual(feedInfo('<rss><channel><title>x</title>'), { language: null, generator: null })
})

// trimPosts: keep the newest 20 by date, not the first 20 in feed order

const DAY_MS = 86400000
const dated = (total, i) => ({ url: `https://x.test/${i}`, date: new Date(Date.now() - (total - i) * DAY_MS).toISOString() })

test('trimPosts: keeps the newest 20 when the feed lists oldest first', t => {
  const oldestFirst = Array.from({ length: 25 }, (_, i) => dated(25, i))
  const kept = trimPosts(oldestFirst)
  t.is(kept.length, 20)
  t.is(kept[0].url, 'https://x.test/24')
  t.is(kept.at(-1).url, 'https://x.test/5')
})

test('trimPosts: undated posts go after dated ones, in feed order', t => {
  const kept = trimPosts([{ url: 'a', date: '' }, dated(2, 0), { url: 'b', date: '' }, dated(2, 1)])
  t.deepEqual(kept.map(post => post.url), ['https://x.test/1', 'https://x.test/0', 'a', 'b'])
})

// a real feed over real http on localhost

const DAY_AGO = (days) => new Date(Date.now() - days * DAY_MS).toUTCString()
const FEED = (count) => `<?xml version="1.0"?><rss version="2.0"><channel><title>Local</title>
${Array.from({ length: count }, (_, i) => `<item><title>p${i}</title><link>https://local.test/p${i}</link>
<pubDate>${DAY_AGO(count - i)}</pubDate><category>music</category><description>hi</description></item>`).join('')}
</channel></rss>`

const serve = async (body) => {
  const server = createServer((req, res) => { res.writeHead(200, { 'content-type': 'application/rss+xml' }); res.end(body) })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  return { url: `http://127.0.0.1:${server.address().port}/feed`, close: () => server.close() }
}

test('fetchSource: returns every post in the feed', async t => {
  const feed = await serve(FEED(30))
  try {
    const result = await fetchSource(feed.url)
    t.is(result.posts.length, 30)
  } finally { feed.close() }
})

test('fetchAndSaveSource: stores the newest posts first from an oldest-first feed', async t => {
  const db = makeDb()
  const feed = await serve(FEED(25))
  try {
    const { sourceData } = await fetchAndSaveSource(db, feed.url)
    t.is(sourceData.posts[0].url, 'https://local.test/p24')
    const [row] = rows(db, 'SELECT latest_post_url FROM sources WHERE url = ?', feed.url)
    t.is(row.latest_post_url, 'https://local.test/p24')
  } finally { feed.close() }
})

test('fetchAndSaveSource: saves post tags so tag pages see it right away', async t => {
  const db = makeDb()
  const feed = await serve(FEED(3))
  try {
    await fetchAndSaveSource(db, feed.url)
    const tagged = rows(db, 'SELECT post_url FROM post_tags WHERE tag = ? ORDER BY post_url', 'music')
    t.deepEqual(tagged.map(row => row.post_url), ['https://local.test/p0', 'https://local.test/p1', 'https://local.test/p2'])
  } finally { feed.close() }
})

// a blog that's down when you click refresh keeps what it had: the next good
// fetch replaces it, not the outage
test('fetchAndSaveSource: a fetch that fails keeps the posts already stored', async t => {
  const web = await makeWeb({ down: { status: { '/feed.xml': 500 } } })
  try {
    const db = makeDb()
    const url = web.feed('down')
    await saveSourceData(db, url, { posts: [{ title: 'Kept', url: 'https://down.test/kept' }], image: 'https://down.test/pic.jpg' })
    await fetchAndSaveSource(db, url)
    const stored = await getSourceData(db, url)
    t.deepEqual(stored.posts.map(post => post.title), ['Kept'])
    t.is(stored.image, 'https://down.test/pic.jpg')
    t.is(stored.statusCode, 500)
  } finally { await web.close() }
})

test('findImage: a relative picture is found against its post', t => {
  t.is(findImage([{ content: '<p>no picture</p>' }, { content: '<img src="/pic.jpg">', url: 'https://a.test/2026/post' }]), 'https://a.test/pic.jpg')
})

test('findImage: no picture is null', t => {
  t.is(findImage([{ content: '<p>words</p>' }]), null)
})
