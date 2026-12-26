import { json, parseJsonBody, sameBlog, cleanFeedUrl, bareHost, blogDomain } from './utils.js'
import { isFullText } from './feed-stats.js'
import { makeId, getSourceData, deleteSourceData, getAllSourceUrls } from './db-sources.js'
import { getFeed, saveFeed, getFeeds, deletePlaylist, getFeedsBySourceUrl, generateUniqueSlug, slugify } from './db-feeds.js'
import { isBlocked, isUrlBlocked, getPending, savePending, getBlocked, saveBlocked, addDismissedDomain } from './db-moderation.js'
import { deletePostTags } from './db-search.js'
import { fetchAndSaveSource, applySourceDatas, fetchSource } from './fetch-source.js'
import { addSourceToPlaylist } from './discover-admin-playlists.js'

// POST /api/discover/admin/validate — batch URL validation
export const handleValidate = async (req, db, domain) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  const urls = Array.isArray(body.urls) ? body.urls.slice(0, 20) : []
  if (!urls.length) return json({ error: 'urls required' }, 400)

  const [feeds, pending, blocked] = await Promise.all([getFeeds(db), getPending(db), getBlocked(db)])
  const sourceList = [...new Set((feeds || []).flatMap(feed => feed.sources || []))]
  const allSourceUrls = new Set(sourceList)
  const pendingUrls = new Set((pending || []).map(waiting => waiting.url))
  const blockedList = blocked || []

  const results = await Promise.all(urls.map(async (rawUrl) => {
    const url = cleanFeedUrl(rawUrl)
    if (!url || !URL.canParse(url)) return { url: rawUrl, status: 'invalid-url' }
    if (isUrlBlocked(url, blockedList)) return { url, status: 'blocked' }
    if (allSourceUrls.has(url)) return { url, status: 'duplicate' }
    if (pendingUrls.has(url)) return { url, status: 'pending' }
    const result = await fetchSource(url, domain)
    if (!result.posts) return { url, status: 'fetch-error', statusCode: result.statusCode, error: result.error }
    if (!result.posts.length) return { url, status: 'no-content' }
    if (!isFullText(result.posts)) return { url, status: 'truncated' }
    const title = result.posts[0]?.feed?.title || new URL(url).hostname
    // a warning, not a wall - the odd blog really does run two feeds
    const duplicateOf = sameBlog(url, sourceList)
    return { url, status: 'valid', duplicateOf, title, postCount: result.posts.length, samplePost: { title: result.posts[0].title, url: result.posts[0].url } }
  }))
  return json(results)
}

// DELETE /api/discover/admin/pending
export const handlePendingReject = async (req, db) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  const url = body.url?.trim()
  if (!url) return json({ error: 'url required' }, 400)
  const pending = await getPending(db)
  const updated = pending.filter(waiting => waiting.url !== url)
  if (updated.length === pending.length) return json({ error: 'not found' }, 404)
  // a no is a review - curate shouldn't suggest it again
  await Promise.all([savePending(db, updated), addDismissedDomain(db, bareHost(url))])
  return json({ ok: true })
}

// GET /api/discover/admin/pending
export const handlePendingList = async (db) => json(await getPending(db))

// POST /api/discover/admin/approve
// a feed lives in playlists - approving with none used to drop it on the floor
export const handleApprove = async (req, db, domain) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  if (!body.playlistId) return json({ error: 'pick a playlist' }, 400)

  const pending = await getPending(db)
  const item = pending.find(waiting => waiting.url === body.url)
  if (!item) return json({ error: 'not found' }, 404)
  const feed = await getFeed(db, body.playlistId)
  if (!feed) return json({ error: 'playlist not found' }, 404)

  await addSourceToPlaylist(db, feed, item.url, domain)
  await savePending(db, pending.filter(waiting => waiting !== item))
  return json({ ok: true })
}

// POST /api/discover/admin/add
export const handleAdd = async (req, db) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)

  const sources = Array.isArray(body.sources) ? body.sources : (body.url ? [body.url] : [])

  if (await isBlocked(db, sources)) return json({ error: 'one or more sources are not accepted' }, 403)

  const title = body.title?.trim()
  if (!title && !sources.length) return json({ error: 'title required' }, 400)
  const id = makeId(sources[0] || title)
  if (await getFeed(db, id)) return json({ error: 'already exists' }, 409)
  const finalTitle = title || new URL(sources[0]).hostname
  const slug = await generateUniqueSlug(db, finalTitle)

  const entry = {
    id,
    slug,
    type: sources.length > 1 ? 'playlist' : 'feed',
    title: finalTitle,
    description: body.description?.trim() || '',
    tags: Array.isArray(body.tags) ? body.tags.map(tag => String(tag).trim().toLowerCase()) : [],
    sources,
    imports: 0,
    featured: body.featured || false,
    active: true,
    updateFrequency: 'unknown',
    lastChecked: null,
    addedAt: new Date().toISOString()
  }
  await saveFeed(db, entry)
  return json({ ok: true, entry })
}

// PATCH /api/discover/admin/:id
export const handleEdit = async (req, db, id) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)

  const feed = await getFeed(db, id)
  if (!feed) return json({ error: 'not found' }, 404)

  if (body.title !== undefined) feed.title = body.title.trim()
  if (body.slug !== undefined) {
    const wanted = slugify(body.slug)
    if (wanted !== feed.slug) {
      const taken = await getFeed(db, wanted)
      if (taken && taken.id !== feed.id) return json({ error: 'slug already taken' }, 409)
      feed.slug = wanted
    }
  }
  if (body.description !== undefined) feed.description = body.description.trim()
  if (Array.isArray(body.tags)) feed.tags = body.tags.map(tag => String(tag).trim().toLowerCase())
  if (Array.isArray(body.sources)) feed.sources = body.sources
  if (body.featured !== undefined) feed.featured = !!body.featured

  await saveFeed(db, feed)
  return json({ ok: true })
}

// DELETE /api/discover/admin/:id
export const handleDelete = async (db, id) => {
  const feed = await getFeed(db, id)
  if (!feed) return json({ error: 'not found' }, 404)
  await deletePlaylist(db, id)
  return json({ ok: true })
}

// POST /api/discover/admin/source/refresh
export const handleSourceRefresh = async (req, db, domain) => {
  const body = await parseJsonBody(req)
  const url = cleanFeedUrl(body?.url)
  if (!url) return json({ error: 'url required' }, 400)
  const { indexEntry } = await fetchAndSaveSource(db, url, domain)
  return json({ ok: true, source: indexEntry })
}

// POST /api/discover/admin/source
export const handleSourceRegister = async (req, db, domain) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  const url = cleanFeedUrl(body.url)
  if (!url) return json({ error: 'url required' }, 400)
  if (!URL.canParse(url)) return json({ error: 'invalid url' }, 400)
  const existing = await getSourceData(db, url)
  if (existing) return json({ ok: true, existing: true })
  // a second feed from a blog that's already here - ask, don't refuse
  if (!body.force) {
    const duplicateOf = sameBlog(url, await getAllSourceUrls(db))
    if (duplicateOf) return json({ ok: false, duplicateOf })
  }
  const { indexEntry } = await fetchAndSaveSource(db, url, domain)
  return json({ ok: true, existing: false, source: indexEntry })
}

// PATCH /api/discover/admin/source
export const handleSourceEdit = async (req, db, domain) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  const oldUrl = body.oldUrl?.trim()
  const newUrl = cleanFeedUrl(body.newUrl)
  if (!oldUrl || !newUrl) return json({ error: 'oldUrl and newUrl required' }, 400)
  if (!URL.canParse(newUrl)) return json({ error: 'invalid url' }, 400)

  const [affected, existingNew] = await Promise.all([getFeedsBySourceUrl(db, oldUrl), getSourceData(db, newUrl)])
  if (oldUrl === newUrl && existingNew?.lastFetched) return json({ ok: true, affected: 0 })
  affected.forEach(feed => { feed.sources = feed.sources.map(sourceUrl => sourceUrl === oldUrl ? newUrl : sourceUrl) })

  let sourceData
  if (existingNew?.lastFetched) {
    sourceData = existingNew
  } else {
    ;({ sourceData } = await fetchAndSaveSource(db, newUrl, domain))
  }

  for (const feed of affected) {
    const sourceDatas = await Promise.all(
      (feed.sources || []).map(url => url === newUrl ? sourceData : getSourceData(db, url))
    )
    if (!sourceDatas.filter(Boolean).length) continue
    applySourceDatas(feed, sourceDatas, { keepOnEmpty: true })
  }

  await Promise.all([
    ...affected.map(feed => saveFeed(db, feed)),
    ...(oldUrl !== newUrl ? [deleteSourceData(db, oldUrl), deletePostTags(db, oldUrl)] : [])
  ])
  return json({ ok: true, affected: affected.length })
}

// DELETE /api/discover/admin/source
export const handleSourceDelete = async (req, db) => {
  const body = await parseJsonBody(req)
  if (!body) return json({ error: 'invalid json' }, 400)
  const url = cleanFeedUrl(body.url)
  if (!url) return json({ error: 'url required' }, 400)

  const [affected, data] = await Promise.all([getFeedsBySourceUrl(db, url), getSourceData(db, url)])
  // a cut blog was reviewed - without this curate offers it right back
  const home = blogDomain(url, data)
  await Promise.all([
    ...affected.map(feed => { feed.sources = feed.sources.filter(sourceUrl => sourceUrl !== url); return saveFeed(db, feed) }),
    home ? addDismissedDomain(db, home) : Promise.resolve(),
    deleteSourceData(db, url),
    deletePostTags(db, url)
  ])
  return json({ ok: true, affected: affected.length })
}

// GET /api/discover/admin/blocked
export const handleBlockedList = async (db) => json(await getBlocked(db))

// PUT /api/discover/admin/blocked
export const handleBlockedSave = async (req, db) => {
  const body = await parseJsonBody(req)
  if (!body || !Array.isArray(body.entries)) return json({ error: 'entries array required' }, 400)
  const entries = [...new Set(body.entries.map(entry => String(entry).trim()).filter(Boolean))]
  await saveBlocked(db, entries)
  return json({ ok: true, count: entries.length })
}
