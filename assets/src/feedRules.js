const decodeEntity = (_, entity) => {
  const lower = entity.toLowerCase()
  if (lower === 'amp') return '&'
  if (lower === 'lt') return '<'
  if (lower === 'gt') return '>'
  if (lower === 'quot') return '"'
  if (lower === 'apos' || lower === '#39') return "'"
  if (lower === 'nbsp' || lower === '#160') return ' '
  if (entity[0] === '#') {
    const code = entity[1] === 'x' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10)
    return isNaN(code) ? '' : String.fromCharCode(code)
  }
  return ''
}

const decodeEntities = (str) => {
  let decoded = str.replace(/&([a-z#0-9]+);/gi, decodeEntity)
  decoded = decoded.replace(/&([a-z#0-9]+);/gi, decodeEntity)
  return decoded
}

// quoted attribute values are skipped whole: wordpress puts escaped html in
// data-image-description, and decoding it puts a > inside the quotes
export const ANY_TAG_RE = /<(?:[^>"']|"[^"]*"|'[^']*')*>/g

// block tags end a word, inline ones don't: </p><p> is a space, <b>un</b>x isn't
const BLOCK_TAG = /^<\/?(?:p|div|br|hr|li|ul|ol|dt|dd|h[1-6]|blockquote|pre|figure|figcaption|table|tr|td|th|section|article|header|footer)\b/i
// <sup><a href="#fn1">1</a></sup> reads as "models1" once stripped
const FOOTNOTE_REF = /<sup\b(?:[^>"']|"[^"]*"|'[^']*')*>\s*<a\b(?:[^>"']|"[^"]*"|'[^']*')*?\shref=["']#[^"']*["'](?:[^>"']|"[^"]*"|'[^']*')*>[^<]*<\/a>\s*<\/sup>/gi

export const stripHtml = (str) => {
  if (!str) return ''
  return decodeEntities(str)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(FOOTNOTE_REF, '')
    .replace(ANY_TAG_RE, tag => BLOCK_TAG.test(tag) ? ' ' : '')
    .replace(/<[^>]*$/, '')
    .replace(/\s+/g, ' ')
    .trim()
}

// relative links resolve against the post, so /tag?t=x points at their site
const safeHref = (href, base) => {
  try {
    const url = new URL(href, base || undefined)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    // absolute hrefs pass through as written
    return /^https?:/i.test(href) ? href : url.href
  } catch { return null }
}

const IMAGE_EXT = /\.(jpe?g|png|gif|webp|svg)(\?|$)/i

const linkifyImages = (str) => {
  str = str.replace(/<a href="(https?:\/\/[^"]+)"[^>]*>\s*https?:\/\/[^\s<]+\s*<\/a>/gi, (_, href) => {
    return IMAGE_EXT.test(href)
      ? `<img src="${href}" loading="lazy" referrerpolicy="no-referrer" style="max-width:100%;height:auto;">`
      : `<a href="${href}" target="_blank" rel="noopener">${href}</a>`
  })
  str = str.replace(/(["'>]?)(https?:\/\/[^\s<>"']+)/g, (match, prefix, url) => {
    if (prefix) return match
    return IMAGE_EXT.test(url)
      ? `<img src="${url}" loading="lazy" referrerpolicy="no-referrer" style="max-width:100%;height:auto;">`
      : `<a href="${url}" target="_blank" rel="noopener">${url}</a>`
  })
  return str
}

const isWhitelistedEmbed = (src) => {
  try {
    const parsed = new URL(src)
    const host = parsed.hostname
    if (host === 'youtube.com' || host === 'www.youtube.com') return true
    if (host === 'player.vimeo.com' || host === 'vimeo.com') return true
    if (parsed.pathname.startsWith('/videos/embed/')) return true // PeerTube
    return false
  } catch { return false }
}

const youtubePoster = (src) => {
  try {
    const id = new URL(src).pathname.split('/').filter(Boolean).pop()
    return id ? `https://img.youtube.com/vi/${id}/hqdefault.jpg` : ''
  } catch { return '' }
}

export const embedToLazy = (html) => {
  if (!html) return ''
  return html.replace(/<iframe([^>]*)>[\s\S]*?<\/iframe>/gi, (_, attrs) => {
    const match = attrs.match(/src=["']([^"']+)["']/i)
    if (!match || !isWhitelistedEmbed(match[1])) return ''
    const src = match[1]
    const poster = youtubePoster(src)
    return `<div class="video-embed" data-src="${src}">
      ${poster ? `<img src="${poster}" alt="" loading="lazy">` : '<div class="video-embed-placeholder"></div>'}
      <button class="video-play-btn" aria-label="Play video">▶</button>
    </div>`
  })
}

export const escHtml = (text) => String(text ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))

// tags we rebuild, and the only attributes each keeps. anything else is
// dropped and its text kept. rebuilt, not filtered: a blocklist missed
// <svg onload=x> and every other unquoted handler
const KEEP = Object.fromEntries(
  ('p br hr div span wbr strong b em i s del sup sub small mark code pre kbd samp var ' +
  'blockquote q cite ul dl dt dd table thead tbody tfoot tr caption colgroup figure figcaption summary a')
    .split(' ').map(tag => [tag, []]))
Object.assign(KEEP, {
  ol: ['start', 'reversed'],
  li: ['value'],
  col: ['span'],
  th: ['colspan', 'rowspan'],
  td: ['colspan', 'rowspan'],
  details: ['open'],
  abbr: ['title'],
  time: ['datetime'],
  img: ['alt', 'title', 'width', 'height'],
  audio: ['controls', 'preload'],
  video: ['controls', 'preload', 'width', 'height'],
  source: ['type'],
  iframe: ['width', 'height', 'title', 'allowfullscreen', 'frameborder']
})
const VOID = new Set(['br', 'hr', 'wbr', 'img', 'col', 'source'])
const URL_ATTRS = { a: 'href', img: 'src', audio: 'src', video: 'src', source: 'src', iframe: 'src' }

const ATTR_RE = /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g
const TAG_RE = /<(\/?)([a-zA-Z][\w-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g

const rebuildTag = (close, rawName, attrStr, base) => {
  let name = rawName.toLowerCase()
  if (/^h[1-6]$/.test(name)) name = 'strong'
  const allowed = KEEP[name]
  if (!allowed) return ''
  if (close) return VOID.has(name) ? '' : `</${name}>`
  const attrs = {}
  for (const [, attrName, v1, v2, v3] of attrStr.matchAll(ATTR_RE)) {
    const key = attrName.toLowerCase()
    if (!(key in attrs)) attrs[key] = v1 ?? v2 ?? v3 ?? ''
  }
  const out = []
  const urlAttr = URL_ATTRS[name]
  if (urlAttr) {
    const url = attrs[urlAttr] && safeHref(attrs[urlAttr], base)
    if (name === 'iframe' && !(url && isWhitelistedEmbed(url))) return ''
    // a link with nowhere safe to go is just its text; an image with no src is nothing
    if (!url) return name === 'img' ? '' : name === 'a' ? '' : `<${name}>`
    out.push(`${urlAttr}="${escHtml(url)}"`)
  }
  for (const key of allowed) if (key in attrs) out.push(attrs[key] === '' ? key : `${key}="${escHtml(attrs[key])}"`)
  if (name === 'a') out.push('target="_blank"', 'rel="noopener"')
  // some blogs refuse their pictures to other sites: say nothing about where from
  if (name === 'img') out.push('referrerpolicy="no-referrer"')
  return `<${name}${out.length ? ' ' + out.join(' ') : ''}>`
}

// escaped feeds (&lt;p&gt;...) arrive with their markup as entities - that
// gets decoded once, twice for the double-escapers. a post whose markup is
// real keeps its entities as written: its &lt;svg&gt; code sample is text
const OURS_TAIL = /<(img|audio) [^>]*style="[^"]*margin-top:[^"]*"[^>]*>(<\/audio>)?$/
const unescapeMarkup = (str) => {
  let text = str
  for (let i = 0; i < 2; i++) {
    const body = text.replace(OURS_TAIL, '')
    if (/<[a-z/!]/i.test(body) || !/&(amp;)?lt;[a-z/!]/i.test(body)) break
    text = text.replace(/&([a-z#0-9]+);/gi, decodeEntity)
  }
  // the rest (&#39;, &#32;, &amp;) is safe to decode, just never into < or >
  return text.replace(/&([a-z#0-9]+);/gi, (whole, entity) => { const char = decodeEntity(whole, entity); return char === '<' || char === '>' ? whole : char })
}

export const sanitizeContent = (str, base = null) => {
  if (!str) return ''
  const html = unescapeMarkup(str)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|noscript|template|textarea|title|xmp|object|iframe)\b[^>]*>[\s\S]*?<\/\1>/gi, whole =>
      /^<iframe/i.test(whole) ? whole.replace(/>[\s\S]*<\/iframe>$/i, '></iframe>') : '')
  let out = ''
  let last = 0
  for (const match of html.matchAll(TAG_RE)) {
    out += html.slice(last, match.index).replace(/</g, '&lt;').replace(/>/g, '&gt;')
    out += rebuildTag(match[1], match[2], match[3], base)
    last = match.index + match[0].length
  }
  out += html.slice(last).replace(/</g, '&lt;').replace(/>/g, '&gt;')
  return linkifyImages(out)
}

// only bare text: tags, existing links and code pass through untouched
const SKIP_HASHTAGS = /(<a\b[\s\S]*?<\/a>|<(pre|code)\b[\s\S]*?<\/\2>|<[^>]*>)/i

// rss <author> is "email (Name)"; show the name, never the address
const EMAIL = /\S+@\S+\.\S+/
export const authorName = (author) => {
  const name = (author || '').trim()
  const paren = name.match(/^\S+@\S+\s*\((.+)\)$/)
  if (paren) return paren[1].trim()
  return EMAIL.test(name) ? '' : name
}

// "author · feed", once when they're the same name. FossilHuntress and
// FOSSIL HUNTRESS count as the same
const bare = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const sourceLabel = (author, feedTitle) => {
  const name = authorName(author)
  if (!name) return feedTitle || ''
  if (!feedTitle || bare(name) === bare(feedTitle)) return name
  return `${name} · ${feedTitle}`
}

export const linkifyHashtags = (str) => {
  if (!str) return ''
  return str.split(SKIP_HASHTAGS)
    .map((part, i) => i % 3 === 0
      ? (part || '').replace(/([="/@#&a-zA-Z0-9]?)#([a-zA-Z0-9_]+)/g, (match, prefix, tag) => {
          if (prefix || !/[a-z]/i.test(tag)) return match
          return `<a href="/tag/${tag.toLowerCase()}">#${tag}</a>`
        })
      : i % 3 === 1 ? part : '')
    .join('')
}

export const processContent = (str, feedUrl = null, postUrl = null) => {
  if (!str) return ''
  return linkifyHashtags(sanitizeContent(str, postUrl || feedUrl))
}

export const blurb = (html, maxLen = 420) => {
  const text = stripHtml(html).trim()
  if (text.length <= maxLen) return text
  const cut = text.slice(0, maxLen)
  const last = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'))
  return last > maxLen * 0.5 ? text.slice(0, last + 1) : cut.trimEnd() + '…'
}

// a post's row text: the page and the server cut it the same way
export const postBlurb = html => blurb((html || '').replace(/<style[\s\S]*?<\/style>/gi, ''))

export const extractFirstImage = (html, base = null) => {
  if (!html) return ''
  const decoded = decodeEntities(html)
  // first image that resolves; relative ones are skipped when there's no base
  for (const match of decoded.matchAll(/<img\b(?:[^>"']|"[^"]*"|'[^']*')*?\ssrc=["']([^"']+)["']/gi)) {
    const src = safeHref(match[1], base)
    if (src) return src
  }
  return ''
}
