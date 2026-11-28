import { unit as test } from '../testpup.js'
import { sourceOrder } from '../../assets/admin/source-order.js'

const ok = (url) => ({ url, statusCode: 200, hasPosts: true, frequency: 'daily' })
const quiet = (url, latestPostDate) => ({ url, statusCode: 200, hasPosts: true, frequency: 'inactive', latestPostDate })

test('sourceOrder: quiet feeds lead the healthy ones, longest dark first', t => {
  const sources = [
    ok('https://a.com'),
    quiet('https://soleliu.com', '2026-06-16'),
    ok('https://z.com'),
    quiet('https://notthebe.ee', '2025-12-29'),
    quiet('https://bldgblog.com', '2026-03-22')
  ]
  t.deepEqual([...sources].sort(sourceOrder).map(s => s.url), [
    'https://notthebe.ee',
    'https://bldgblog.com',
    'https://soleliu.com',
    'https://a.com',
    'https://z.com'
  ])
})

test('sourceOrder: failing and empty feeds still come first', t => {
  const sources = [
    quiet('https://old.com', '2024-01-01'),
    { url: 'https://empty.com', statusCode: 200, hasPosts: false },
    { url: 'https://broken.com', statusCode: 500 }
  ]
  t.deepEqual([...sources].sort(sourceOrder).map(s => s.url), [
    'https://broken.com',
    'https://empty.com',
    'https://old.com'
  ])
})

test('sourceOrder: a quiet feed with no date sorts as the oldest', t => {
  const sources = [quiet('https://dated.com', '2026-01-01'), quiet('https://nodate.com', null)]
  t.deepEqual([...sources].sort(sourceOrder).map(s => s.url), ['https://nodate.com', 'https://dated.com'])
})
