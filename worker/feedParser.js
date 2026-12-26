// rss and atom into posts. a feed is whatever a stranger's server sends, so
// every field is checked
import { authorName, ANY_TAG_RE } from '../assets/src/feedRules.js'
import { isoDate } from './utils.js'

export const safeUrl = (url) => {
  if (!url) return ''
  try {
    const parsed = new URL(url)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return ''
    return url.replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
  } catch { return '' }
}

export const extractTag = (xml, tag) => {
  const match = xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'i'))
  return match ? match[1].trim() : ''
}

export const extractCdata = (str) => {
  const match = str.match(/<!\[CDATA\[([\s\S]*?)\]\]>/)
  return match ? match[1].trim() : str.trim()
}

// one pass, so an escaped &amp;lt; stays &lt;
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
const decodeEntities = (str) => str.replace(/&(amp|lt|gt|quot|apos|#x[0-9a-f]+|#\d+);/gi, (whole, entity) => {
  if (entity[0] !== '#') return NAMED[entity.toLowerCase()]
  const hex = entity[1].toLowerCase() === 'x'
  return String.fromCodePoint(hex ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10))
})

// a post's html: cdata as is, else xml text, escaped
const postHtml = (str) => {
  const match = str.match(/<!\[CDATA\[([\s\S]*?)\]\]>/)
  return match ? match[1].trim() : decodeEntities(str.trim())
}

export const extractAttr = (xml, tag, attr) => {
  const match = xml.match(new RegExp(`<${tag}[^>]*${attr}=["']([^"']*)["'][^>]*>`, 'i'))
  return match ? match[1] : ''
}

// Extract all <category> values (RSS text content or Atom term= attr)
export const extractCategories = (xml) => {
  const cats = []
  for (const [, term] of xml.matchAll(/<category[^>]+term=["']([^"']+)["'][^>]*\/?>/gi)) cats.push(term)
  for (const match of xml.matchAll(/<category[^>]*>([^<]+)<\/category>/gi)) {
    if (!match[0].includes('term=')) cats.push(match[1].trim())
  }
  return cats
}

const HEX_COLOR = /^[0-9a-f]{3,8}$/i
const HEX_ENTITY = /^x[0-9a-f]+$/i // &#x2019; &#xa0; etc
const FOOTNOTE = /^fn(?:ref)?\d*$/i // fn1 fn2 fnref1 fnref2

// require # not preceded by & ( " ' = to avoid entities + markdown/html anchors
const CONTENT_TAG_RE = /(?<![&("'=])#([a-zA-Z][a-zA-Z0-9_-]*)/g

export const normalizeTag = (raw) => raw.toLowerCase().replace(/[^a-z0-9]/g, '')

export const extractPostTags = (categoryXml, content) => {
  const tags = new Set()
  for (const category of extractCategories(categoryXml)) {
    // blosxom-style path categories (/movies/commentary/horror) tag by the last part
    const raw = category.trim()
    const tag = normalizeTag(raw.startsWith('/') ? raw.split('/').filter(Boolean).pop() || '' : raw)
    if (tag.length >= 2 && !HEX_COLOR.test(tag) && !HEX_ENTITY.test(tag) && !FOOTNOTE.test(tag)) tags.add(tag)
  }
  if (content) {
    // escaped feeds (&lt;a href=&quot;#conclusion&quot;&gt;) keep their markup
    // past the tag strip, and every heading anchor became a hashtag
    const text = decodeEntities(content).replace(ANY_TAG_RE, ' ')
    for (const [, found] of text.matchAll(CONTENT_TAG_RE)) {
      const tag = normalizeTag(found)
      if (tag.length >= 2 && !HEX_COLOR.test(tag) && !HEX_ENTITY.test(tag) && !FOOTNOTE.test(tag)) tags.add(tag)
    }
  }
  return [...tags].slice(0, 5)
}

// either quote style - blogger writes xmlns='...'
export const isAtom = (xml) =>
  /xmlns=["']http:\/\/www\.w3\.org\/2005\/Atom["']/.test(xml) ||
  xml.trimStart().startsWith('<feed')

export const parseFeedTitle = (xml, url = '') => {
  const title = decodeEntities(extractCdata(extractTag(xml, 'title')))
  if (title) return title
  const tagMatch = url.match(/\/tags\/([^./]+)/)
  return tagMatch ? `#${tagMatch[1]}` : ''
}

// RSS

const splitItems = (xml) => {
  const items = []
  // attributes allowed: <item rdf:about=…>, <entry xml:lang=…>, blogger's <entry gd:etag=…>
  const re = /<item\b[^>]*>([\s\S]*?)<\/item>/gi
  let match
  while ((match = re.exec(xml)) !== null) items.push(match[1])
  return items
}

const parseRssItem = (itemXml, feedMeta, isPodcast = false) => {
  const enclosureUrl = extractAttr(itemXml, 'enclosure', 'url')
  const enclosureType = extractAttr(itemXml, 'enclosure', 'type') || ''
  const isAudioEnclosure = enclosureType.startsWith('audio/')
  const isImageEnclosure = enclosureType.startsWith('image/')
  const content = postHtml(
    extractTag(itemXml, 'content:encoded') || extractTag(itemXml, 'description')
  )
  const mediaUrl = extractAttr(itemXml, 'media:content', 'url')
  const imgUrl = (mediaUrl && !content.includes(mediaUrl))
    ? mediaUrl
    : (enclosureUrl && isImageEnclosure && !content.includes(enclosureUrl))
        ? enclosureUrl
        : ''
  const imgTag = imgUrl ? `<img src="${safeUrl(imgUrl)}" loading="lazy" style="max-width:100%;display:block;margin-top:0.5em;">` : ''
  const audioTag = enclosureUrl && isPodcast && isAudioEnclosure && !content.includes('<audio')
    ? `<audio controls src="${safeUrl(enclosureUrl)}" style="width:100%;margin-top:1em;"></audio>`
    : ''
  const rawTitle = decodeEntities(extractCdata(extractTag(itemXml, 'title')))
  const title = rawTitle || feedMeta.title || ''
  return {
    title,
    url: decodeEntities(extractCdata(extractTag(itemXml, 'link')).replace(/<[^>]+>/g, '').trim()),
    date: isoDate(extractTag(itemXml, 'pubDate') || extractTag(itemXml, 'dc:date')) || '',
    content: content + imgTag + audioTag,
    author: authorName(extractCdata(extractTag(itemXml, 'dc:creator') || extractTag(itemXml, 'author'))),
    tags: extractPostTags(itemXml, content),
    feed: feedMeta
  }
}

// Atom

// the post is rel="alternate" (or no rel); blogger lists replies, edit, self first
const linkAttr = (tag, name) => tag.match(new RegExp(`\\s${name}=["']([^"']*)["']`, 'i'))?.[1]
const atomPostUrl = (entryXml) => {
  const links = entryXml.match(/<link\b[^>]*>/gi) || []
  const post = links.find(link => (linkAttr(link, 'rel') || 'alternate') === 'alternate')
  return decodeEntities(linkAttr(post || links[0] || '', 'href') || '')
}

const splitEntries = (xml) => {
  const entries = []
  const re = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi
  let match
  while ((match = re.exec(xml)) !== null) entries.push(match[1])
  return entries
}

const parseAtomEntry = (entryXml, feedMeta) => {
  const videoId = extractCdata(extractTag(entryXml, 'yt:videoId'))
  const thumbnail = videoId
    ? `<a href="${safeUrl(`https://www.youtube.com/watch?v=${videoId}`)}" target="_blank" rel="noopener"><img src="${safeUrl(`https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`)}" loading="lazy" style="max-width:100%;display:block;margin:0 auto;"></a>`
    : ''
  const content = postHtml(extractTag(entryXml, 'content') || extractTag(entryXml, 'summary'))
  return {
    title: decodeEntities(extractCdata(extractTag(entryXml, 'title'))),
    url: atomPostUrl(entryXml) || extractCdata(extractTag(entryXml, 'link')),
    date: isoDate(extractTag(entryXml, 'published') || extractTag(entryXml, 'updated')) || '',
    content: thumbnail + content,
    author: authorName(extractCdata(extractTag(extractTag(entryXml, 'author'), 'name'))),
    tags: extractPostTags(entryXml, content),
    feed: feedMeta
  }
}

// the blog's own picture: rss <image>, else atom <logo> or <icon>. only
// before the first post, so a post's image is never mistaken for it
// (copied from blogroll)
const feedImage = (xml, base) => {
  const firstPost = xml.search(/<(item|entry)\b/i)
  const head = firstPost > 0 ? xml.slice(0, firstPost) : xml
  const found = /<image\b[^>]*>[\s\S]*?<url>\s*(?:<!\[CDATA\[)?\s*([^<\]\s]+)/i.exec(head) ||
    /<logo>\s*([^<\s]+)/i.exec(head) || /<icon>\s*([^<\s]+)/i.exec(head)
  if (!found) return null
  try {
    const url = new URL(decodeEntities(found[1]), base)
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null
  } catch { return null }
}

// Public API

export const parseFeed = (xml, feedConfig) => {
  const feedMeta = { title: parseFeedTitle(xml, feedConfig.url), url: feedConfig.url, image: feedImage(xml, feedConfig.url) }
  const isPodcast = xml.includes('xmlns:itunes')
  return isAtom(xml)
    ? splitEntries(xml).map(entry => parseAtomEntry(entry, feedMeta))
    : splitItems(xml).map(i => parseRssItem(i, feedMeta, isPodcast))
}
