import { cleanFeedUrl } from './utils.js'

const parseStats = json => { try { return json ? JSON.parse(json) : null } catch { return null } }

export const getPending = async (db) => {
  const rows = await db.prepare('SELECT url, title, description, submitted_at, stats FROM pending ORDER BY submitted_at').all()
  return rows.results.map(row => ({ url: row.url, title: row.title || '', description: row.description || '', submittedAt: row.submitted_at, stats: parseStats(row.stats) }))
}

export const savePending = async (db, list) => {
  const stmts = [db.prepare('DELETE FROM pending')]
  for (const item of list) {
    stmts.push(db.prepare('INSERT INTO pending (url, title, description, submitted_at, stats) VALUES (?,?,?,?,?)').bind(
      cleanFeedUrl(item.url), item.title || '', item.description || '', item.submittedAt || new Date().toISOString(), item.stats ? JSON.stringify(item.stats) : null
    ))
  }
  await db.batch(stmts)
}

export const getBlocked = async (db) => {
  const rows = await db.prepare('SELECT domain FROM blocked ORDER BY domain').all()
  return rows.results.map(row => row.domain)
}

export const saveBlocked = async (db, list) => {
  const stmts = [db.prepare('DELETE FROM blocked'), ...list.map(domain => db.prepare('INSERT INTO blocked (domain) VALUES (?)').bind(domain))]
  await db.batch(stmts)
}

// Exact match or subdomain only - a bare substring check would let
// "example.com" match "notexample.com.evil.org".
export const isUrlBlocked = (url, blockedList) => {
  try {
    const host = new URL(url).hostname.replace(/^www\./, '')
    return blockedList.some(blocked => host === blocked || host.endsWith('.' + blocked))
  } catch { return false }
}

export const isBlocked = async (db, sources) => {
  const blocked = await getBlocked(db)
  if (!blocked.length) return false
  return sources.some(url => isUrlBlocked(url, blocked))
}

// Curate candidates / dismissed domains

export const getCandidates = async (db) => {
  // quiet first - see quietFirst in curate.js
  const rows = await db.prepare('SELECT * FROM curate_candidates ORDER BY score ASC, first_seen DESC').all()
  return rows.results.map(row => ({
    domain: row.domain,
    score: row.score,
    sources: JSON.parse(row.sources || '[]'),
    firstSeen: row.first_seen,
    probedAt: row.probed_at,
    feedUrl: row.feed_url,
    stats: parseStats(row.stats),
    rejected: row.rejected || null
  }))
}

// writes only what changed: rewriting 150 rows to change two was ~600
// writes a day for nothing
export const saveCandidates = async (db, list) => {
  const stored = new Map((await getCandidates(db)).map(candidate => [candidate.domain, candidate]))
  const row = candidate => [candidate.score, JSON.stringify(candidate.sources || []), candidate.firstSeen || null, candidate.probedAt || null, candidate.feedUrl || null, candidate.stats ? JSON.stringify(candidate.stats) : null, candidate.rejected || null]
  const wanted = new Map(list.map(candidate => [candidate.domain, candidate]))
  const stmts = []
  for (const domain of stored.keys()) {
    if (!wanted.has(domain)) stmts.push(db.prepare('DELETE FROM curate_candidates WHERE domain=?').bind(domain))
  }
  for (const [domain, candidate] of wanted) {
    const prev = stored.get(domain)
    if (!prev) {
      stmts.push(db.prepare(
        'INSERT INTO curate_candidates (domain, score, sources, first_seen, probed_at, feed_url, stats, rejected) VALUES (?,?,?,?,?,?,?,?)'
      ).bind(domain, ...row(candidate)))
    } else if (JSON.stringify(row(prev)) !== JSON.stringify(row(candidate))) {
      stmts.push(db.prepare(
        'UPDATE curate_candidates SET score=?, sources=?, first_seen=?, probed_at=?, feed_url=?, stats=?, rejected=? WHERE domain=?'
      ).bind(...row(candidate), domain))
    }
  }
  if (stmts.length) await db.batch(stmts)
}

export const getDismissedDomains = async (db) => {
  const rows = await db.prepare('SELECT domain FROM dismissed_domains').all()
  return rows.results.map(row => row.domain)
}

export const addDismissedDomain = async (db, domain) => {
  await db.prepare('INSERT OR IGNORE INTO dismissed_domains (domain) VALUES (?)').bind(domain).run()
}
