import { parseFeed } from './feedParser.js'
import { saveSourceData, updateSourceMeta, getSourceData } from './db-sources.js'
import { extractFirstImage } from '../assets/src/feedRules.js'
import { savePostTags } from './db-search.js'

// Extract the human site URL from RSS/Atom XML (not the feed URL itself)
const parseSiteUrl = (xml) => {
  // Atom: <link rel="alternate" href="...">
  const atom = xml.match(/<link[^>]+rel=["']alternate["'][^>]+href=["']([^"']+)["']/i) ||
    xml.match(/<link[^>]+href=["']([^"']+)["'][^>]+rel=["']alternate["']/i)
  if (atom?.[1]?.startsWith('http')) return atom[1]
  // RSS 2.0: channel-level <link> — strip <item> blocks first so item links don't match
  const stripped = xml.replace(/<item>[\s\S]*?<\/item>/gi, '')
  const rss = stripped.match(/<link>([^<]+)<\/link>/i)
  const url = rss?.[1]?.trim()
  return url?.startsWith('http') ? url : null
}

// what the feed says about itself: <language> / xml:lang, and <generator>
// (Substack, WordPress...). only the channel part, before the first item
export const feedInfo = (xml) => {
  const head = xml.split(/<(item|entry)[\s>]/i)[0]
  const language = (head.match(/<language>\s*([^<\s]+)\s*<\/language>/i) || head.match(/<feed\b[^>]*xml:lang=["']([^"']+)["']/i))?.[1] || null
  const generator = head.match(/<generator\b[^>]*>([\s\S]*?)<\/generator>/i)?.[1]?.replace(/<!\[CDATA\[|\]\]>/g, '').trim() || null
  return { language, generator }
}

const stripProcessingInstructions = (xml) => xml.replace(/<\?(?!xml\s)[^?]*\?>/gi, '')

// Each fork should identify itself as its own instance, not as the original.
export const discoverUA = (domain) => domain ? `discover/1.0 (+https://${domain}; RSS reader)` : 'discover/1.0 (RSS reader)'
const fetchHeaders = (domain) => ({ 'User-Agent': discoverUA(domain), Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml, */*' })

// Generous for even a large RSS feed, small enough to bound a malicious or
// misbehaving server from making us buffer an unbounded response. Enforced
// by counting streamed bytes rather than trusting Content-Length, which a
// server can omit or lie about.
const MAX_RESPONSE_BYTES = 5 * 1024 * 1024

export const readLimitedText = async (res, maxBytes) => {
  const reader = res.body.getReader()
  const chunks = []
  let total = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > maxBytes) {
      await reader.cancel()
      return null
    }
    chunks.push(value)
  }
  const merged = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) { merged.set(chunk, offset); offset += chunk.length }
  return new TextDecoder().decode(merged)
}

// Manual redirect following - each hop is a subrequest, and the free plan
// allows 50 a run. 2 hops max, 3 fetches per feed worst case.
export const fetchSource = async (url, domain) => {
  try {
    let currentUrl = url
    const headers = fetchHeaders(domain)
    for (let hop = 0; hop <= 2; hop++) {
      const res = await fetch(currentUrl, { redirect: 'manual', signal: AbortSignal.timeout(10000), headers })
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location')
        if (!loc) return { posts: null, statusCode: res.status }
        currentUrl = loc.startsWith('http') ? loc : new URL(loc, currentUrl).href
        continue
      }
      if (!res.ok) return { posts: null, statusCode: res.status }
      const text = await readLimitedText(res, MAX_RESPONSE_BYTES)
      if (text === null) return { posts: null, statusCode: res.status, error: 'response too large' }
      const xml = stripProcessingInstructions(text)
      return { posts: parseFeed(xml, { url }), siteUrl: parseSiteUrl(xml), ...feedInfo(xml), statusCode: res.status }
    }
    return { posts: null, statusCode: 0, error: 'too many redirects' }
  } catch (err) {
    return { posts: null, statusCode: 0, error: err?.message || String(err) }
  }
}

export const computeFrequency = (posts) => {
  if (!posts?.length) return null
  const now = Date.now()
  const cutoff90 = now - 90 * 24 * 60 * 60 * 1000
  const recent = posts.filter(p => p.date && new Date(p.date).getTime() > cutoff90)
  if (!recent.length) return 'inactive'
  if (recent.length >= 20) return 'daily'
  if (recent.length >= 8) return 'weekly'
  if (recent.length >= 2) return 'monthly'
  return 'inactive'
}

// the first picture in any post, found against its post's url
export const findImage = posts => (posts || []).map(post => extractFirstImage(post.content, post.url)).find(Boolean) || null

// newest first by date, not feed order: some feeds list oldest first. undated go last
const byNewest = (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)

// what we keep of a post, newest 20 - the parser's extras (enclosures etc) stay behind
export const trimPosts = posts => [...posts].sort(byNewest).slice(0, 20).map(p => ({ title: p.title, url: p.url, date: p.date, author: p.author, feed: p.feed, content: p.content, tags: p.tags }))

// one fetch of one blog, saved - the cron's and the admin's. a failed fetch
// only records the failure: what's stored stays till a good fetch replaces it
export const fetchAndSaveSource = async (db, url, domain) => {
  const lastFetched = new Date().toISOString()
  const result = await fetchSource(url, domain)
  let sourceData
  if (result.posts) {
    const posts = trimPosts(result.posts)
    const image = findImage(result.posts) || (await getSourceData(db, url))?.image || null
    sourceData = { url, siteUrl: result.siteUrl || null, posts, image, frequency: computeFrequency(result.posts), title: posts[0]?.feed?.title || null, statusCode: result.statusCode ?? null, error: null, lastFetched }
    await saveSourceData(db, url, sourceData)
    await savePostTags(db, url, posts)
  } else {
    await updateSourceMeta(db, url, { statusCode: result.statusCode ?? 0, error: result.error || null, lastFetched })
    sourceData = await getSourceData(db, url)
  }
  const posts = sourceData?.posts || []
  const indexEntry = { url, lastFetched, statusCode: sourceData?.statusCode ?? null, error: sourceData?.error || null, hasPosts: posts.length > 0, latestPostUrl: posts[0]?.url || null, latestPostDate: posts[0]?.date || null, image: sourceData?.image || null, frequency: sourceData?.frequency || null, addedAt: lastFetched }
  return { sourceData, indexEntry }
}

// Recompute feed metadata from current source data.
// keepOnEmpty: true in cron (transient fetch failures shouldn't wipe existing posts)
export const applySourceDatas = (feed, sourceDatas, { keepOnEmpty = false } = {}) => {
  const valid = sourceDatas.filter(Boolean)
  const allPosts = valid.flatMap(s => s.posts || []).sort((a, b) => new Date(b.date) - new Date(a.date))
  const freshPosts = valid.map(s => s.posts?.[0]).filter(Boolean).sort((a, b) => new Date(b.date) - new Date(a.date))
  feed.previewPosts = keepOnEmpty && !freshPosts.length ? (feed.previewPosts || []) : freshPosts
  feed.coverImage = valid.map(s => s.image).find(Boolean) || feed.coverImage || null
  feed.updateFrequency = computeFrequency(allPosts) ?? feed.updateFrequency ?? null
}
