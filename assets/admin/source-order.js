// default list: failing first, then empty, then fine, alphabetical
const rank = source => source.statusCode === 200 && source.hasPosts ? 2 : source.statusCode === 200 ? 1 : 0
export const sourceOrder = (a, b) => rank(a) - rank(b) || a.url.localeCompare(b.url)

// filtered to stale/dead: longest dark first, undated before everything
export const lastPostTime = (iso) => {
  const time = iso ? new Date(iso).getTime() : NaN
  return isNaN(time) ? -Infinity : time
}
export const quietOrder = (a, b) =>
  lastPostTime(a.latestPostDate) - lastPostTime(b.latestPostDate) || a.url.localeCompare(b.url)
