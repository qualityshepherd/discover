import { stripHtml, postBlurb, extractFirstImage, sourceLabel, escHtml } from './feedRules.js'

const formatDate = (dateStr) => {
  try {
    return new Date(dateStr).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' })
  } catch { return dateStr }
}

export const feedDomain = (url) => {
  try { return new URL(url).hostname } catch { return '' }
}

const thumbPlaceholder = (label) => {
  const letter = (label || '?')[0].toUpperCase()
  const hue = [...(label || '')].reduce((sum, char) => sum + char.charCodeAt(0), 0) % 360
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="120" viewBox="0 0 120 120"><rect width="120" height="120" fill="hsl(${hue},25%,22%)"/><text x="60" y="78" font-size="56" font-family="sans-serif" fill="hsl(${hue},40%,65%)" text-anchor="middle">${letter}</text></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

const safeUrl = (url) => {
  try {
    const { protocol } = new URL(url)
    return protocol === 'https:' || protocol === 'http:' ? url : ''
  } catch { return '' }
}

export const feedsItemTemplate = (item) => {
  const url = safeUrl(item.url)
  const domain = feedDomain(url)
  const avatar = domain ? `https://www.google.com/s2/favicons?domain=${domain}&sz=16` : ''
  const avatarImg = avatar ? `<img class="feed-avatar" src="${avatar}" alt="" referrerpolicy="no-referrer">` : ''
  const dateStr = formatDate(item.date)
  // the owner gets the post and reads it here. a guest gets its row, worked
  // out by the server, and reads the post on its own site
  const reader = 'content' in item
  // the post's picture, else its blog's, else a letter
  const thumb = (reader ? extractFirstImage(item.content || '', item.url) : safeUrl(item.thumb || '')) ||
    safeUrl(item.feed?.image || '') || thumbPlaceholder(item.feed?.title || domain)
  const text = reader ? postBlurb(item.content) : escHtml(item.blurb || '')
  const home = url ? `${new URL(url).origin}/` : ''
  const body = reader
    ? '<div class="feed-body feed-open">'
    : `<a class="feed-body" href="${escHtml(url)}" target="_blank" rel="noopener">`

  const sourceName = escHtml(sourceLabel(item.author, item.feed?.title || domain))
  const playlistBadge = item.playlists?.length
    ? item.playlists.map(playlist => `<a class="feed-playlist-badge" href="/discover/${escHtml(playlist.slug || playlist.id)}">${escHtml(playlist.title)}</a>`).join('')
    : (item.fromPlaylist && item.fromPlaylistId
        ? `<a class="feed-playlist-badge" href="/discover/${escHtml(item.fromPlaylistSlug || item.fromPlaylistId)}">in: ${escHtml(item.fromPlaylist)}</a>`
        : '')

  return `
  <div class="post feed-post" data-url="${escHtml(url)}" data-feed-url="${escHtml(safeUrl(item.feed?.url || ''))}">
    <div class="feed-meta">
      ${home
        ? `<a class="feed-source-name" href="${escHtml(home)}" target="_blank" rel="noopener" title="${sourceName}">${avatarImg}${sourceName}</a>`
        : `<span class="feed-source-name" title="${sourceName}">${avatarImg}${sourceName}</span>`}
      ${url
        ? `<a class="date" href="${escHtml(url)}" target="_blank" rel="noopener">${escHtml(dateStr)}</a>`
        : `<span class="date">${escHtml(dateStr)}</span>`}
    </div>
    ${body}
      <img class="feed-thumb" src="${escHtml(thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer">
      <div class="feed-body-text">
        ${item.title ? `<h2 class="post-title">${stripHtml(item.title)}</h2>` : ''}
        ${text ? `<p class="feed-blurb">${text}</p>` : ''}
      </div>
    ${reader ? '</div>' : '</a>'}
    ${playlistBadge ? `<div class="feed-playlists">${playlistBadge}</div>` : ''}
  </div>
  `
}
