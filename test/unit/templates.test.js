import { unit as test } from '../testpup.js'
import { feedsItemTemplate } from '../../assets/src/templates.js'

const post = { title: 'Hi', url: 'https://a.test/2026/hi', date: '2026-12-01T00:00:00Z', feed: { title: 'A blog', url: 'https://a.test/feed' } }
const owner = { ...post, content: '<p>A whole post.</p>' }
const guest = { ...post, blurb: 'A whole post.', thumb: 'https://a.test/pic.jpg' }

test('feedsItemTemplate: the blog\'s name links to its homepage', t => {
  t.ok(feedsItemTemplate(owner).includes('class="feed-source-name" href="https://a.test/"'))
})

test('feedsItemTemplate: the blog\'s avatar is part of the homepage link', t => {
  t.ok(/<a class="feed-source-name" href="https:\/\/a.test\/"[^>]*>\s*<img class="feed-avatar"/.test(feedsItemTemplate(owner)))
})

// the old permalink: the date is the way to the post itself
test('feedsItemTemplate: the date links to the post', t => {
  t.ok(/<a class="date" href="https:\/\/a.test\/2026\/hi" target="_blank" rel="noopener">/.test(feedsItemTemplate(owner)))
})

test('feedsItemTemplate: with the post in hand, its title and blurb open the reader', t => {
  const row = feedsItemTemplate(owner)
  t.ok(row.includes('feed-open'))
  t.ok(row.includes('A whole post.'))
})

test('feedsItemTemplate: a guest\'s title and blurb open the post on its own site', t => {
  const row = feedsItemTemplate(guest)
  t.falsy(row.includes('feed-open'))
  t.ok(row.includes('<a class="feed-body" href="https://a.test/2026/hi" target="_blank" rel="noopener">'))
  t.ok(row.includes('A whole post.'))
  t.ok(row.includes('src="https://a.test/pic.jpg"'))
})

test('feedsItemTemplate: a guest\'s blurb is text, not html', t => {
  t.ok(feedsItemTemplate({ ...guest, blurb: 'a <b> b' }).includes('a &lt;b&gt; b'))
})
