import { unit as test } from '../testpup.js'
import { isEdgeCacheable } from '../../worker/cache.js'

const get = (path, init) => new Request(`https://discover.brine.dev${path}`, init)

test('isEdgeCacheable: public RSS and discover read routes', t => {
  for (const path of [
    '/api/discover/new',
    '/api/discover/tag/rss',
    '/api/discover/search?q=cats',
    '/api/discover/abc123/rss'
  ]) t.ok(isEdgeCacheable(get(path)), path)
})

test('isEdgeCacheable: never caches random, admin, writes, or authed requests', t => {
  for (const path of ['/api/discover/random', '/api/discover/admin/status', '/api/feed/brine', '/api/discover']) {
    t.falsy(isEdgeCacheable(get(path)), path)
  }
  t.falsy(isEdgeCacheable(get('/api/discover/new', { method: 'POST' })))
  t.falsy(isEdgeCacheable(get('/api/discover/new', { headers: { authorization: 'Bearer x' } })))
})
