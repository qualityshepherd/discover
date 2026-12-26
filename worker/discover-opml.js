import { json, xmlAttr } from './utils.js'
import { opmlDoc } from '../assets/src/opml.js'
import { getFeed, getFeeds } from './db-feeds.js'
import { getSourceData } from './db-sources.js'
import { EDGE_CACHE_CONTROL } from './cache.js'

export const toOpml = (feeds) => opmlDoc(feeds.flatMap(feed => (feed.sources || []).map(url => ({ title: feed.title, url }))))

// GET /api/discover/:id/opml
export const handleOpml = async (db, id, reqUrl) => {
  let entry
  if (id === 'all') {
    const feeds = await getFeeds(db) || []
    entry = { title: 'discover', sources: [...new Set(feeds.flatMap(feed => feed.sources || []))] }
  } else {
    entry = await getFeed(db, id)
    if (entry?.slug && entry.slug !== id) return Response.redirect(new URL(`/api/discover/${entry.slug}/opml`, reqUrl), 301)
  }
  if (!entry) return json({ error: 'not found' }, 404)

  return new Response(toOpml([entry]), {
    headers: {
      'Content-Type': 'text/x-opml',
      'Content-Disposition': `attachment; filename="discover-${id}.opml"`
    }
  })
}

// GET /api/discover/:id/rss
export const handlePlaylistRss = async (db, id, reqUrl) => {
  const entry = await getFeed(db, id)
  if (!entry) return json({ error: 'not found' }, 404)
  if (entry.slug && entry.slug !== id) return Response.redirect(new URL(`/api/discover/${entry.slug}/rss`, reqUrl), 301)

  const sourceDatas = await Promise.all((entry.sources || []).map(url => getSourceData(db, url)))
  const posts = sourceDatas
    .filter(Boolean)
    .flatMap(source => source.posts || [])
    .sort((a, b) => new Date(b.date) - new Date(a.date))

  const base = new URL(reqUrl).origin
  const items = posts.map(post => `
    <item>
      <title>${xmlAttr(post.title)}</title>
      <link>${xmlAttr(post.url)}</link>
      <guid>${xmlAttr(post.url)}</guid>
      ${post.date ? `<pubDate>${new Date(post.date).toUTCString()}</pubDate>` : ''}
      ${post.author || post.feed?.title ? `<author>${xmlAttr(post.author || post.feed?.title)}</author>` : ''}
      ${post.feed?.title ? `<source url="${xmlAttr(post.feed.url)}">${xmlAttr(post.feed.title)}</source>` : ''}
    </item>`).join('')

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0">
  <channel>
    <title>${xmlAttr(entry.title)} · discover</title>
    <description>${xmlAttr(entry.description)}</description>
    <link>${base}/discover/${id}</link>
    ${items}
  </channel>
</rss>`

  return new Response(xml, {
    headers: {
      'Content-Type': 'application/rss+xml; charset=utf-8',
      'Cache-Control': EDGE_CACHE_CONTROL
    }
  })
}
