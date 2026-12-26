import { rssCopyBtnHtml, opmlLinkHtml, linkCopyBtnHtml } from './playlist-actions.js'
import { escHtml } from '../src/feedRules.js'

export const renderTag = (tag, active = false) =>
  `<button class="discover-tag${active ? ' active' : ''}" data-tag="${escHtml(tag)}">#${escHtml(tag)}</button>`

const AVATAR_COLORS = ['#5878a8', '#5a8f6a', '#9e6848', '#7050a0', '#987c30', '#3a8888', '#9a4858', '#607838']

export const avatarColor = (str) => {
  let hash = 0
  for (let i = 0; i < str.length; i++) hash = Math.imul(31, hash) + str.charCodeAt(i) | 0
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length]
}

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'and', 'for', 'to', 'by', 'with', 'at', 'on'])

export const avatarLetter = (title) =>
  title.split(/\s+/)
    .filter(word => !STOP_WORDS.has(word.toLowerCase()) && /[a-z]/i.test(word))
    .slice(0, 2)
    .map(word => word.charAt(0).toUpperCase())
    .join('')

export const renderCard = (entry) => {
  const sourceCount = (entry.sources || []).length
  const freq = entry.updateFrequency && entry.updateFrequency !== 'unknown' ? entry.updateFrequency : ''
  const color = avatarColor(entry.id)
  const letter = avatarLetter(entry.title)
  const coverImg = entry.coverImage
  const coverHtml = coverImg
    ? `<div class="discover-card-cover" aria-hidden="true"><img src="${coverImg}" alt="" loading="lazy"><div class="discover-card-cover-scrim"></div></div>`
    : ''
  // always hand out the slug if there's one - prettier, and what shows up
  // in chalk. hex id still resolves, we just don't give it out ourselves
  const linkId = entry.slug || entry.id
  return `
  <div class="discover-card" data-id="${linkId}" data-letter="${letter}" style="--card-accent:${color}">
    ${coverHtml}
    <div class="discover-card-body">
      ${entry.featured ? '<span class="discover-featured">featured</span>' : ''}
      <a class="discover-card-title" href="/discover/${linkId}">${entry.title}</a>
      ${entry.description ? `<div class="discover-card-desc">${entry.description}</div>` : ''}
      <div class="discover-card-meta">
        ${sourceCount ? `<span class="discover-type">${sourceCount} feeds</span>` : ''}
        ${freq ? `<span class="discover-freq">${freq}</span>` : ''}
      </div>
      ${(entry.tags || []).length ? `<div class="discover-tags">${(entry.tags || []).map(tag => renderTag(tag)).join('')}</div>` : ''}
      <div class="discover-card-actions">
        ${rssCopyBtnHtml(linkId)}
        ${opmlLinkHtml(linkId)}
        ${linkCopyBtnHtml(linkId)}
      </div>
    </div>
  </div>`
}
