import { unit as test } from '../testpup.js'
import { makeDb } from '../helpers/db.js'
import { handleSourceEdit } from '../../worker/discover-admin-sources.js'
import { saveFeed } from '../../worker/db-feeds.js'
import { saveSourceData } from '../../worker/db-sources.js'
import { savePostTags } from '../../worker/db-search.js'

const OLD = 'https://a.test/feed'
const NEW = 'https://a.test/rss'
const post = { title: 'Hi', url: 'https://a.test/hi', date: new Date().toISOString(), tags: ['rss'] }

test('handleSourceEdit: the old feed url\'s tags go with it', async t => {
  const db = makeDb()
  await saveFeed(db, { id: 'p1', slug: 'p1', title: 'P1', sources: [OLD] })
  await saveSourceData(db, OLD, { posts: [post], lastFetched: Date.now() })
  await saveSourceData(db, NEW, { posts: [post], lastFetched: Date.now() })
  await savePostTags(db, OLD, [post])
  const req = new Request('https://discover.test', { method: 'PATCH', body: JSON.stringify({ oldUrl: OLD, newUrl: NEW }) })
  await handleSourceEdit(req, db, 'discover.test')
  t.is(db.sqlite.prepare('SELECT count(*) AS n FROM post_tags WHERE source_url = ?').get(OLD).n, 0)
})
