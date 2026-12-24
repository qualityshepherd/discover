import { unit as test } from '../testpup.js'
import { parseFeed } from '../../worker/feedParser.js'
import { feedsItemTemplate } from '../../assets/src/templates.js'

// a post with no picture of its own shows its blog's: the feed's <image>,
// atom's <logo> or <icon>. only then a letter
const rss = '<rss><channel><title>brine.dev</title><image><url>/me.png</url><title>brine.dev</title></image>' +
  '<item><title>On Constraints</title><link>https://brine.dev/posts/on-constraints</link><description>&lt;p&gt;words&lt;/p&gt;</description></item></channel></rss>'

test('parseFeed: each post knows its feed\'s own picture, resolved against the feed', t => {
  t.is(parseFeed(rss, { url: 'https://brine.dev/rss/blog' })[0].feed.image, 'https://brine.dev/me.png')
})

test('parseFeed: atom\'s logo, else its icon', t => {
  const atom = icon => `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title>${icon}<entry><title>x</title><link href="https://a.example/p"/><content>hi</content></entry></feed>`
  t.is(parseFeed(atom('<logo>https://a.example/logo.png</logo>'), { url: 'https://a.example/feed' })[0].feed.image, 'https://a.example/logo.png')
  t.is(parseFeed(atom('<icon>https://a.example/icon.png</icon>'), { url: 'https://a.example/feed' })[0].feed.image, 'https://a.example/icon.png')
})

test('parseFeed: a post\'s own image is not the feed\'s picture', t => {
  const xml = '<rss><channel><title>B</title><item><title>x</title><link>https://b.example/p</link><description>&lt;img src="https://b.example/post.png"&gt;</description></item></channel></rss>'
  t.is(parseFeed(xml, { url: 'https://b.example/feed' })[0].feed.image, null)
})

test('card: no image in the post shows the feed\'s picture, not a letter', t => {
  const [post] = parseFeed(rss, { url: 'https://brine.dev/rss/blog' })
  t.contains(feedsItemTemplate(post), 'src="https://brine.dev/me.png"')
})

test('card: no picture anywhere is still a letter', t => {
  const [post] = parseFeed(rss.replace(/<image>.*?<\/image>/, ''), { url: 'https://brine.dev/rss/blog' })
  t.contains(feedsItemTemplate(post), 'data:image/svg+xml')
})

// randomwire answers 403 when the referrer is discover, 200 when there is none
test('card: its pictures load without saying where from, so hotlink blocks pass', t => {
  const [post] = parseFeed(rss.replace('&lt;p&gt;words', '&lt;img src="https://brine.dev/photo.jpg"&gt;&lt;p&gt;words'), { url: 'https://brine.dev/rss/blog' })
  const images = feedsItemTemplate(post).match(/<img\b[^>]*>/g)
  t.is(images.length, 2)
  for (const image of images) t.contains(image, 'referrerpolicy="no-referrer"')
})
