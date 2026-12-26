// Curate suggestions: blogs your blogs link to, found, read and checked
// by machine, so the list you see is only ones worth a look.
import { getBlocked, getDismissedDomains, getCandidates, saveCandidates, isUrlBlocked, getPending } from './db-moderation.js'
import { getSourceDataBulk } from './db-sources.js'
import { getCronState, setCronState } from './db-auth.js'
import { feedStats, rejectReason, consentSignals } from './feed-stats.js'
import { fetchSource, discoverUA } from './fetch-source.js'
import { bareHost, blogDomain } from './utils.js'
import { shuffle } from '../assets/src/shuffle.js'

const VIDEO_DOMAINS = new Set(['youtube.com', 'youtu.be', 'vimeo.com', 'dailymotion.com', 'twitch.tv', 'rumble.com'])

const SKIP_CURATE_DOMAINS = new Set([
  'twitter.com', 'x.com', 't.co', 'facebook.com', 'fb.com', 'instagram.com',
  'linkedin.com', 'reddit.com', 'redd.it', 'tiktok.com', 'pinterest.com',
  'wikipedia.org', 'archive.org', 'web.archive.org',
  'google.com', 'apple.com', 'microsoft.com', 'amazon.com', 'amzn.to',
  'paypal.com', 'stripe.com', 'netlify.app', 'vercel.app', 'github.io',
  'wp.com', 'wordpress.com',
  // big sites everyone links that aren't blogs. exact match, so
  // someone.substack.com still counts - only the platform itself is out
  'medium.com', 'goodreads.com', 'mastodon.social', 'bsky.app', 'threads.net',
  'substack.com', 'reuters.com', 'bbc.co.uk', 'bbc.com', 'nytimes.com',
  'theguardian.com', 'washingtonpost.com', 'apnews.com', 'bloomberg.com',
  'cnn.com', 'npr.org', 'imdb.com', 'spotify.com', 'open.spotify.com',
  'news.ycombinator.com', 'stackoverflow.com', 'en.wikipedia.org',
  'doi.org', 'commons.wikimedia.org', 'kickstarter.com', 'buttondown.com'
])

// a probe now reads the whole feed, and parsing is cpu - 3 a run fits the
// free plan forever. the rebuild button takes bigger bites.
export const PROBES_PER_RUN = 3
export const REBUILD_PROBES = 50
const PROBE_CONCURRENCY = 5

// Reads just the start of a response - enough to see <rss or <feed - then
// hangs up, so a probe never downloads someone's whole homepage twice
const peek = async (res, maxBytes = 8192) => {
  const reader = res.body?.getReader()
  if (!reader) return ''
  let text = ''
  const decoder = new TextDecoder()
  while (text.length < maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    text += decoder.decode(value, { stream: true })
  }
  await reader.cancel().catch(() => {})
  return text
}

const looksLikeFeed = text => /<(rss|feed|rdf:RDF)[\s>]/i.test(text)

// A <link> tag's attributes come in any order - matching type-then-href as
// one regex swapped its groups for href-then-type pages and "found" feeds
// at https://site/rss that were never there.
export const findFeedLink = (html, base) => {
  for (const [tag] of html.matchAll(/<link\b[^>]*>/gi)) {
    if (!/type=["']application\/(rss|atom)\+xml["']/i.test(tag)) continue
    const href = tag.match(/href=["']([^"']+)["']/i)?.[1]
    if (!href) continue
    try { return new URL(href.replace(/&amp;/g, '&'), base).href } catch {}
  }
  return null
}

// Every answer is checked by reading it: a content-type saying "xml" isn't
// proof (app pages and error pages say it too - play.google.com/atom.xml).
// site is where the link pointed: scheme, host and port. seen.html gets the
// homepage, so its consent signals cost no extra fetch
export const probeFeedUrl = async (site, myDomain, seen = {}) => {
  const get = (url, ms) => fetch(url, { signal: AbortSignal.timeout(ms), headers: { 'User-Agent': discoverUA(myDomain) } })
  const isFeed = async (url) => {
    try {
      const res = await get(url, 4000)
      return res.ok && looksLikeFeed(await peek(res))
    } catch { return false }
  }
  try {
    const res = await get(site, 5000)
    if (res.ok) {
      seen.html = await res.text()
      const declared = findFeedLink(seen.html, `${site}/`)
      if (declared && await isFeed(declared)) return declared
    }
  } catch {}
  for (const path of ['/feed', '/rss', '/atom.xml', '/feed.xml', '/rss.xml', '/index.xml']) {
    if (await isFeed(`${site}${path}`)) return `${site}${path}`
  }
  return null
}

// find the feed, then read it for real so the checks have posts to look at
const probeCandidate = async (site, myDomain) => {
  const seen = {}
  const feedUrl = await probeFeedUrl(site, myDomain, seen)
  if (!feedUrl) return null
  const result = await fetchSource(feedUrl, myDomain)
  return { feedUrl, posts: result.posts || [], siteUrl: result.siteUrl || null, language: result.language || null, generator: result.generator || null, consent: consentSignals(seen.html) }
}

const PROBE_RETRY_MS = 30 * 86400000
// a machine no is soft - blogs change, and the checks are guesses
const REJECT_RETRY_MS = 90 * 86400000

// Fewest votes first. One or two of your blogs linking someone is a friend
// or a find; 3+ is overwhelmingly a magazine, a platform or a hot take.
// Ties go newest first so fresh singletons rotate through.
const quietFirst = (a, b) => (a.score - b.score) || String(b.firstSeen || '').localeCompare(String(a.firstSeen || ''))

// a vote is a blog, not a feed - one blog curated twice (posts + podcast)
// is still one person vouching, so votes are blog domains
const voters = sources => new Set(sources).size

// site.sebasmonia.com is curated, so sebasmonia.com is the same person.
// walks the candidate's parents and checks its children, both ways
export const sameSite = (known) => {
  const parents = new Set()
  for (const host of known) {
    const labels = host.split('.')
    for (let i = 1; i < labels.length - 1; i++) parents.add(labels.slice(i).join('.'))
  }
  return domain => {
    if (!domain) return false
    if (known.has(domain) || parents.has(domain)) return true
    const labels = domain.split('.')
    for (let i = 1; i < labels.length - 1; i++) if (known.has(labels.slice(i).join('.'))) return true
    return false
  }
}

export const buildCurateCandidates = async (db, sourceUrls, freshData, myDomain, random = Math.random, { probes = PROBES_PER_RUN, now: nowMs = Date.now() } = {}) => {
  if (!freshData.size) return { probed: 0, passed: 0 }

  const knownDomains = new Set(sourceUrls.map(bareHost).filter(Boolean))
  // a feed on feedburner/feedpress isn't the blog - the blog is where its
  // site and posts live. without this every feedburner blog was one voter,
  // and a curated blog could show up as a candidate for itself
  for (const [url, data] of freshData) knownDomains.add(blogDomain(url, data))
  // waiting in pending is already reviewed, or about to be
  for (const pending of await getPending(db)) knownDomains.add(bareHost(pending.url))
  const isKnown = sameSite(knownDomains)

  const dismissed = new Set(await getDismissedDomains(db))
  const blocked = await getBlocked(db)
  const isOut = domain => !domain || SKIP_CURATE_DOMAINS.has(domain) || dismissed.has(domain) || isUrlBlocked(`https://${domain}`, blocked)
  const domainSources = new Map()
  // the first link to each domain is where its probe goes
  const sites = new Map()

  for (const [sourceUrl, data] of freshData) {
    if (!data?.posts?.length) continue
    const fromDomain = blogDomain(sourceUrl, data)
    if (!fromDomain) continue
    for (const post of data.posts) {
      if (!post.content) continue
      for (const [, href] of post.content.matchAll(/href=["']([^"']+)["']/g)) {
        try {
          const link = new URL(href)
          // mailto:, tel: and friends parse fine with no hostname - all of them
          // were scoring as one domain called "" (26 votes, top of the queue)
          if (link.protocol !== 'http:' && link.protocol !== 'https:') continue
          const domain = link.hostname.replace(/^www\./, '')
          if (domain === fromDomain) continue
          if (VIDEO_DOMAINS.has(domain) || SKIP_CURATE_DOMAINS.has(domain)) continue
          if (isKnown(domain) || isOut(domain)) continue
          if (!sites.has(domain)) sites.set(domain, link.origin)
          if (!domainSources.has(domain)) domainSources.set(domain, new Set())
          domainSources.get(domain).add(fromDomain)
        } catch {}
      }
    }
  }

  if (!domainSources.size) return { probed: 0, passed: 0 }

  // shuffle then a stable sort, so ties come out random. in scan order one
  // prolific linker's list ate every probe turn
  const scored = shuffle([...domainSources.entries()]
    .map(([domain, srcs]) => ({ domain, site: sites.get(domain), score: voters([...srcs]), sources: [...srcs] })), random)
  scored.sort(quietFirst)

  // blocked, dismissed or skip-listed after it became a candidate - drop it now
  const candidates = (await getCandidates(db)).filter(candidate => !isOut(candidate.domain))

  for (const entry of candidates) {
    const srcs = domainSources.get(entry.domain)
    if (srcs) {
      // votes add up across scans
      entry.sources = [...new Set([...entry.sources, ...srcs])]
      entry.score = voters(entry.sources)
    }
  }

  const now = new Date(nowMs).toISOString()
  const age = candidate => nowMs - Date.parse(candidate.probedAt || 0)
  // failed probes are remembered (no feed) so the queue keeps moving, and
  // retried after a month; machine no's after three
  const live = candidates.filter(candidate => {
    if (!candidate.feedUrl) return age(candidate) < PROBE_RETRY_MS
    if (candidate.rejected) return age(candidate) < REJECT_RETRY_MS
    return true
  })
  const tried = new Set(live.map(candidate => candidate.domain))
  const newToProbe = scored.filter(({ domain }) => !tried.has(domain)).slice(0, probes)

  const probeOne = async ({ domain, site, score, sources }) => {
    const found = await probeCandidate(site, myDomain)
    const stats = found ? feedStats(found, domain, knownDomains) : null
    // an alias host can lead to a blog we have. rachelandrewcouk.onyx-sites.io
    // is rachelandrew.co.uk, and the feed it hands back says so
    const home = found ? blogDomain(found.feedUrl, found) : null
    const alias = home && home !== domain && (isKnown(home) || isOut(home))
    const rejected = alias ? `same blog as ${home}` : stats ? rejectReason(stats, nowMs) : null
    // a re-probed row keeps its votes and first sighting
    const prev = candidates.find(candidate => candidate.domain === domain)
    return { domain, score: prev?.score ?? score, sources: prev?.sources ?? sources, firstSeen: prev?.firstSeen || now, probedAt: now, feedUrl: found?.feedUrl || null, stats, rejected }
  }
  // a few at a time - 50 in a row runs past cloudflare's 100s request limit
  for (let i = 0; i < newToProbe.length; i += PROBE_CONCURRENCY) {
    live.push(...await Promise.all(newToProbe.slice(i, i + PROBE_CONCURRENCY).map(probeOne)))
  }

  const probedNow = live.slice(live.length - newToProbe.length)
  const passed = probedNow.filter(candidate => candidate.feedUrl && !candidate.rejected).length

  // probing takes a minute and the queue is open meanwhile. saving the list
  // read at the start put back anything dismissed or approved during it
  const fresh = new Set(newToProbe.map(candidate => candidate.domain))
  const [storedNow, dismissedNow] = await Promise.all([getCandidates(db), getDismissedDomains(db)])
  const stillStored = new Set(storedNow.map(candidate => candidate.domain))
  const goneNow = new Set(dismissedNow)
  const keep = live.filter(candidate => !goneNow.has(candidate.domain) && (fresh.has(candidate.domain) || stillStored.has(candidate.domain)))

  // no cap - the checks cull, and a stored row is a probe never repeated
  await saveCandidates(db, keep)
  return { probed: newToProbe.length, passed }
}

// daily: it scores against every source's stored posts, not just this
// run's batch, so it's the heaviest pass here
const CURATE_EVERY_MS = 86400000

export const maybeBuildCurateCandidates = async (db, allSourceUrls, freshData, myDomain, now = Date.now()) => {
  const last = await getCronState(db, 'curate:lastRun')
  if (last && now - Date.parse(last) < CURATE_EVERY_MS) return false
  const stored = await getSourceDataBulk(db, allSourceUrls.filter(url => !freshData.has(url)))
  const all = new Map([...stored, ...freshData])
  await buildCurateCandidates(db, allSourceUrls, all, myDomain, Math.random, { now })
  await setCronState(db, 'curate:lastRun', new Date(now).toISOString())
  return true
}
