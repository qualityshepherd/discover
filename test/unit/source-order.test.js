import { unit as test } from '../testpup.js'
import { sourceOrder, quietOrder } from '../../assets/admin/source-order.js'

const ok = (url) => ({ url, statusCode: 200, hasPosts: true, frequency: 'daily' })
const quiet = (url, latestPostDate) => ({ url, statusCode: 200, hasPosts: true, frequency: 'inactive', latestPostDate })

test('sourceOrder: the default list ignores staleness, failing then empty then alphabetical', t => {
  const sources = [
    ok('https://z.com'),
    quiet('https://old.com', '2024-01-01'),
    ok('https://a.com'),
    { url: 'https://empty.com', statusCode: 200, hasPosts: false },
    { url: 'https://broken.com', statusCode: 500 }
  ]
  t.deepEqual([...sources].sort(sourceOrder).map(source => source.url), [
    'https://broken.com',
    'https://empty.com',
    'https://a.com',
    'https://old.com',
    'https://z.com'
  ])
})

test('quietOrder: longest dark first', t => {
  const sources = [
    quiet('https://soleliu.com', '2026-06-16'),
    quiet('https://notthebe.ee', '2025-12-29'),
    quiet('https://bldgblog.com', '2026-03-22')
  ]
  t.deepEqual([...sources].sort(quietOrder).map(source => source.url), [
    'https://notthebe.ee',
    'https://bldgblog.com',
    'https://soleliu.com'
  ])
})

test('quietOrder: no date sorts as the oldest', t => {
  const sources = [quiet('https://dated.com', '2026-01-01'), quiet('https://nodate.com', null)]
  t.deepEqual([...sources].sort(quietOrder).map(source => source.url), ['https://nodate.com', 'https://dated.com'])
})
