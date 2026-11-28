const decodeEntity = (_, e) => {
  const n = e.toLowerCase()
  if (n === 'amp') return '&'
  if (n === 'lt') return '<'
  if (n === 'gt') return '>'
  if (n === 'quot') return '"'
  if (n === 'apos' || n === '#39') return "'"
  if (n === 'nbsp' || n === '#160') return ' '
  if (e[0] === '#') {
    const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return isNaN(code) ? '' : String.fromCharCode(code)
  }
  return ''
}

const decodeEntities = (str) => {
  let s = str.replace(/&([a-z#0-9]+);/gi, decodeEntity)
  s = s.replace(/&([a-z#0-9]+);/gi, decodeEntity)
  return s
}

export const stripHtml = (str) => {
  if (!str) return ''
  return decodeEntities(str)
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]*>/g, '')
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

const stripSubstackFooter = (str) => {
  str = str.replace(/<p[^>]*>[\s\S]*?(?:on (?:Spotify|Apple Music|YouTube|Tidal|Amazon Music)|Subscribe now)[\s\S]*?<\/p>/gi, '')
  str = str.replace(/<a[^>]*>[^<]*on (?:Spotify|Apple Music|YouTube|Tidal|Amazon Music)[^<]*<\/a>/gi, '')
  str = str.replace(/<a[^>]*substack[^>]*>\s*Subscribe now\s*<\/a>/gi, '')
  return str.trimEnd()
}

const stripRedditFooter = (str) => {
  return str.replace(/\s*submitted by\s*<a[^>]*>[\s\S]*?(<\/span>\s*)+$/gi, '').trimEnd()
}

const linkifyImages = (str) => {
  str = str.replace(/<a href="(https?:\/\/[^"]+)"[^>]*>\s*https?:\/\/[^\s<]+\s*<\/a>/gi, (_, href) => {
    return IMAGE_EXT.test(href)
      ? `<img src="${href}" loading="lazy" style="max-width:100%;height:auto;">`
      : `<a href="${href}" target="_blank" rel="noopener">${href}</a>`
  })
  str = str.replace(/(["'>]?)(https?:\/\/[^\s<>"']+)/g, (match, prefix, url) => {
    if (prefix) return match
    return IMAGE_EXT.test(url)
      ? `<img src="${url}" loading="lazy" style="max-width:100%;height:auto;">`
      : `<a href="${url}" target="_blank" rel="noopener">${url}</a>`
  })
  return str
}

const isWhitelistedEmbed = (src) => {
  try {
    const u = new URL(src)
    const h = u.hostname
    if (h === 'youtube.com' || h === 'www.youtube.com') return true
    if (h === 'player.vimeo.com' || h === 'vimeo.com') return true
    if (u.pathname.startsWith('/videos/embed/')) return true // PeerTube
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
    const m = attrs.match(/src=["']([^"']+)["']/i)
    if (!m || !isWhitelistedEmbed(m[1])) return ''
    const src = m[1]
    const poster = youtubePoster(src)
    return `<div class="video-embed" data-src="${src}">
      ${poster ? `<img src="${poster}" alt="" loading="lazy">` : '<div class="video-embed-placeholder"></div>'}
      <button class="video-play-btn" aria-label="Play video">▶</button>
    </div>`
  })
}

export const sanitizeContent = (str, base = null) => {
  if (!str) return ''
  return stripSubstackFooter(linkifyImages(
    stripRedditFooter(
      decodeEntities(str)
        .replace(/<!--[\s\S]*?-->/g, '')
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<style[\s\S]*?<\/style>/gi, '')
        .replace(/<iframe([^>]*)>[\s\S]*?<\/iframe>/gi, (match, attrs) => {
          const m = attrs.match(/src=["']([^"']+)["']/i)
          return m && isWhitelistedEmbed(m[1]) ? match : ''
        })
        .replace(/<(\/?)[h][1-6][^>]*>/gi, '<$1strong>')
        .replace(/<\/?u>/gi, '')
        .replace(/<\/?ins>/gi, '')
        .replace(/\s+style=(["'])[^"']*\1/gi, '')
        .replace(/<base[^>]*\/?>/gi, '')
        // a meta refresh inserted into the page still redirects it
        .replace(/<(meta|link)\b[^>]*\/?>/gi, '')
        .replace(/<input[^>]*\/?>/gi, '')
        .replace(/<object[\s\S]*?<\/object>/gi, '')
        .replace(/<embed[^>]*\/?>/gi, '')
        .replace(/<\/?(form|button|select|option|textarea|marquee|blink)[^>]*>/gi, '')
        .replace(/\s+on\w+="[^"]*"/gi, '')
        .replace(/\s+on\w+='[^']*'/gi, '')
        .replace(/\s+srcset=(["'])[\s\S]*?\1/gi, '')
        .replace(/\s+sizes=(["'])[\s\S]*?\1/gi, '')
        // relative src resolves like links; data:, javascript: and no src are dropped
        .replace(/<img\b([^>]*)>/gi, (match, attrs) => {
          const m = attrs.match(/(?:^|\s)src=(["'])([^"']*)\1/i)
          const src = m && safeHref(m[2], base)
          return src ? match.replace(m[0], ` src="${src}"`) : ''
        })
        .replace(/<a([^>]*)>([\s\S]*?)<\/a>/gi, (_, attrs, inner) => {
          const hrefMatch = attrs.match(/href=["']([^"']*)["']/i)
          if (!hrefMatch) return inner
          const href = safeHref(hrefMatch[1], base)
          return href
            ? `<a href="${href}" target="_blank" rel="noopener">${inner}</a>`
            : inner
        })
    )
  ))
}

// only bare text: tags, existing links and code pass through untouched
const SKIP_HASHTAGS = /(<a\b[\s\S]*?<\/a>|<(pre|code)\b[\s\S]*?<\/\2>|<[^>]*>)/i

// rss <author> is "email (Name)"; show the name, never the address
const EMAIL = /\S+@\S+\.\S+/
export const authorName = (author) => {
  const a = (author || '').trim()
  const paren = a.match(/^\S+@\S+\s*\((.+)\)$/)
  if (paren) return paren[1].trim()
  return EMAIL.test(a) ? '' : a
}

// "author · feed", once when they're the same name. FossilHuntress and
// FOSSIL HUNTRESS count as the same
const bare = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const sourceLabel = (author, feedTitle) => {
  const name = authorName(author)
  if (!name) return feedTitle || ''
  if (!feedTitle || bare(name) === bare(feedTitle)) return name
  return `${name} · ${feedTitle}`
}

export const linkifyHashtags = (str, feedOrigin = null) => {
  if (!str) return ''
  return str.split(SKIP_HASHTAGS)
    .map((part, i) => i % 3 === 0
      ? (part || '').replace(/([="/@#&a-zA-Z0-9]?)#([a-zA-Z0-9_]+)/g, (match, prefix, tag) => {
          if (prefix || !/[a-z]/i.test(tag)) return match
          const url = feedOrigin
            ? `${feedOrigin}/tags/${tag}`
            : `/tag?t=${encodeURIComponent(tag.toLowerCase())}`
          return `<a href="${url}" target="_blank" rel="noopener">#${tag}</a>`
        })
      : i % 3 === 1 ? part : '')
    .join('')
}

export const linkifyMentions = (str, feedOrigin = null) => {
  if (!str) return ''
  return str.replace(/([=/"@]?)@([a-zA-Z0-9_]+)(?:@([a-zA-Z0-9._-]+\.[a-zA-Z]{2,}))?/g, (match, prefix, user, instance) => {
    if (prefix) return match
    if (instance) return `<a href="https://${instance}/@${user}" target="_blank" rel="noopener">${match}</a>`
    if (!feedOrigin) return match
    return `<a href="${feedOrigin}/@${user}" target="_blank" rel="noopener">${match}</a>`
  })
}

export const processContent = (str, feedUrl = null, postUrl = null) => {
  if (!str) return ''
  const origin = feedUrl
    ? (() => { try { return new URL(feedUrl).origin } catch { return null } })()
    : null
  return linkifyMentions(linkifyHashtags(sanitizeContent(str, postUrl || feedUrl), origin), origin)
}

export const blurb = (html, maxLen = 420) => {
  const text = stripHtml(html).trim()
  if (text.length <= maxLen) return text
  const cut = text.slice(0, maxLen)
  const last = Math.max(cut.lastIndexOf('.'), cut.lastIndexOf('!'), cut.lastIndexOf('?'))
  return last > maxLen * 0.5 ? text.slice(0, last + 1) : cut.trimEnd() + '…'
}

export const extractFirstImage = (html, base = null) => {
  if (!html) return ''
  const decoded = decodeEntities(html)
  // first image that resolves; relative ones are skipped when there's no base
  for (const m of decoded.matchAll(/<img\b[^>]*?\ssrc=["']([^"']+)["']/gi)) {
    const src = safeHref(m[1], base)
    if (src) return src
  }
  return ''
}
