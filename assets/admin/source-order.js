// failing first, then empty, then fine. quiet feeds lead the fine ones,
// longest dark first, so stale/dead can be worked top-down
const rank = s => s.statusCode === 200 && s.hasPosts ? 2 : s.statusCode === 200 ? 1 : 0
const isQuiet = s => s.statusCode === 200 && s.frequency === 'inactive'
const lastPost = s => {
  const t = s.latestPostDate ? new Date(s.latestPostDate).getTime() : NaN
  return isNaN(t) ? -Infinity : t
}

export const sourceOrder = (a, b) =>
  rank(a) - rank(b) ||
  isQuiet(b) - isQuiet(a) ||
  (isQuiet(a) ? lastPost(a) - lastPost(b) : 0) ||
  a.url.localeCompare(b.url)
