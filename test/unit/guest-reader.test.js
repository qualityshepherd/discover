// the reader is the owner's: a guest gets each post's row (title, blurb,
// picture) and reads the post itself on the author's site
import { unit as test } from '../testpup.js'
import { makeDb } from '../helpers/db.js'
import { handleDiscover } from '../../worker/discover.js'
import { createSession } from '../../worker/db-auth.js'
import { saveFeed } from '../../worker/db-feeds.js'
import { saveSourceData } from '../../worker/db-sources.js'
import { savePostTags } from '../../worker/db-search.js'
import { guestPost } from '../../worker/guest.js'

const OWNER = 'owner-pubkey'
const HTML = '<style>p{color:red}</style><p>A whole post. <img src="/pic.jpg"> More words.</p>'
const post = { title: 'Hi', url: 'https://a.test/hi', date: new Date().toISOString(), content: HTML, tags: ['rss'], feed: { title: 'A', url: 'https://a.test/feed' } }

const setup = async () => {
  const db = makeDb()
  await createSession(db, 'owner-tok', OWNER, Date.now() + 3600000)
  await createSession(db, 'other-tok', 'someone-else', Date.now() + 3600000)
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'P1', sources: ['https://a.test/feed'], previewPosts: [post] })
  await saveSourceData(db, 'https://a.test/feed', { title: 'A blog', posts: [post] })
  await savePostTags(db, 'https://a.test/feed', [post])
  const env = { DISCOVER_DB: db, OWNER }
  const get = async (path, token) => {
    const headers = token ? { authorization: `Bearer ${token}` } : {}
    const res = await handleDiscover(new Request(`https://discover.test${path}`, { headers }), env, { waitUntil () {} })
    const body = await res.json()
    return { res, posts: Array.isArray(body) ? body : body.posts }
  }
  return { get }
}

const PATHS = ['/api/discover/new', '/api/discover/random', '/api/discover/tag/rss', '/api/discover/search?q=a.test', '/api/discover/p1']

test('guestPost: the row without the post, its blurb and picture worked out the way the page does', t => {
  const guest = guestPost(post)
  t.is(guest.content, undefined)
  t.is(guest.blurb, 'A whole post. More words.')
  t.is(guest.thumb, 'https://a.test/pic.jpg')
  t.is(guest.title, 'Hi')
})

test('guestPost: a post with no picture has no thumb', t => {
  t.is(guestPost({ ...post, content: '<p>words</p>' }).thumb, null)
})

test('public post routes: a guest never gets the post\'s full text', async t => {
  const { get } = await setup()
  for (const path of PATHS) {
    const { posts } = await get(path)
    t.ok(posts.length, path)
    t.is(posts[0].content, undefined, path)
    t.is(posts[0].blurb, 'A whole post. More words.', path)
  }
})

test('public post routes: the owner gets the whole post, never cached for anyone else', async t => {
  const { get } = await setup()
  for (const path of PATHS) {
    const { res, posts } = await get(path, 'owner-tok')
    t.is(posts[0].content, HTML, path)
    t.is(res.headers.get('cache-control'), 'private, no-store', path)
  }
})

test('public post routes: someone else\'s login is a guest', async t => {
  const { get } = await setup()
  const { posts } = await get('/api/discover/new', 'other-tok')
  t.is(posts[0].content, undefined)
})

// the same url answers a guest and the owner differently: a browser can't
// hand one the other's copy
test('public post routes: the answer varies on who\'s asking', async t => {
  const { get } = await setup()
  for (const path of PATHS) {
    t.ok((await get(path)).res.headers.get('vary')?.toLowerCase().includes('authorization'), path)
  }
})
