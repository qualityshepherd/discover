// A fake blogosphere: one real http server, one blog per *.localhost host.
// Blogs are plain objects, read on every request, so a test can change
// one mid-run. No mocks: the code under test does real fetches.
//
//   alice: { roll: ['bob'], posts: [{ links: ['bob'] }] }
//
// roll: friend names. absent = not on blogroll. rollFormat: 'opml' | 'text'
// rollLink: put any href in the tag (a data: url, another host)
// posts: { slug, title, date, url, text, links, feedLinks, categories }. a link is a blog
//   name, { to, path }, or any http url. feedLinks, if set, replaces links in
//   the feed only. url, if set, is what the feed claims the post's url is.
//   page, if set, is the post page's whole html
// truncated: feed carries no post bodies. status: { path: code }
// image: the feed's own <image> url
// redirect: { path: [to, code] }
// pages: { path: [type, body] } serves exactly these pages and nothing else
import { createServer } from 'node:http'

const esc = text => String(text).replace(/[&<>"]/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[char]))
const DAY = 86400000

export const makeWeb = async (blogs) => {
  const hits = []
  // the handler only runs after listen, so everything below is defined by then
  const server = createServer((req, res) => serve(req, res))
  await new Promise(resolve => server.listen(0, resolve))
  const port = server.address().port

  const domain = name => `${name}.localhost:${port}`
  const home = name => `http://${domain(name)}/`
  const feed = name => `${home(name)}feed.xml`
  const postUrl = (name, slug) => `${home(name)}posts/${slug}`
  const href = link => typeof link === 'string'
    ? /^https?:/.test(link) ? link : home(link)
    : `${home(link.to)}${link.path.replace(/^\//, '')}`

  const postsOf = blog => (blog.posts || []).map((post, i) => ({
    slug: `post-${i + 1}`,
    title: `Post ${i + 1}`,
    date: new Date(Date.now() - i * DAY).toUTCString(),
    links: [],
    ...post
  }))

  const body = (links, text = '<p>Words.</p>') => `${text}${links.map(link => `<p><a href="${esc(href(link))}">a link</a></p>`).join('')}`

  const homepage = (name, blog) => {
    const rollTag = blog.rollLink
      ? `<link rel="blogroll" href="${esc(blog.rollLink)}">`
      : !blog.roll
          ? ''
          : blog.rollFormat === 'text'
            ? '<link rel="blogroll" type="text/plain" href="/blogroll.txt">'
            : '<link rel="blogroll" type="text/x-opml" href="/blogroll.opml">'
    return `<!doctype html><html><head><title>${name}</title>${rollTag}` +
      '<link rel="alternate" type="application/rss+xml" href="/feed.xml">' +
      `</head><body><h1>${name}</h1></body></html>`
  }

  const opml = blog => '<?xml version="1.0"?><opml version="2.0"><body>' +
    blog.roll.map(friend => `<outline text="${friend}" type="rss" xmlUrl="${feed(friend)}" htmlUrl="${home(friend)}"/>`).join('') +
    '</body></opml>'

  const rss = (name, blog) => '<?xml version="1.0"?><rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel>' +
    `<title>${name}</title><link>${home(name)}</link>` +
    (blog.image ? `<image><url>${esc(blog.image)}</url><title>${name}</title></image>` : '') +
    postsOf(blog).map(post => '<item>' +
      `<title>${esc(post.title)}</title><link>${esc(post.url || postUrl(name, post.slug))}</link><pubDate>${post.date}</pubDate>` +
      (blog.truncated
        ? '<description>Words.</description>'
        : `<content:encoded><![CDATA[${body(post.feedLinks || post.links, post.text)}]]></content:encoded>`) +
      (post.categories || []).map(category => `<category>${esc(category)}</category>`).join('') +
      '</item>').join('') +
    '</channel></rss>'

  const page = (name, blog, path) => {
    if (blog.pages) return blog.pages[path] || null
    if (path === '/') return ['text/html', homepage(name, blog)]
    if (path === '/feed.xml') return ['application/rss+xml', rss(name, blog)]
    if (path === '/blogroll.opml' && blog.roll && blog.rollFormat !== 'text') return ['text/x-opml', opml(blog)]
    if (path === '/blogroll.txt' && blog.roll && blog.rollFormat === 'text') return ['text/plain', blog.roll.map(home).join('\n')]
    const post = postsOf(blog).find(candidate => path === `/posts/${candidate.slug}`)
    if (post) return ['text/html', post.page || `<!doctype html><html><body><article><h1>${esc(post.title)}</h1>${body(post.links, post.text)}</article></body></html>`]
    return null
  }

  const serve = (req, res) => {
    const path = new URL(req.url, 'http://x').pathname
    hits.push(`${req.headers.host}${path}`)
    const name = req.headers.host.split('.localhost')[0]
    const blog = Object.hasOwn(blogs, name) ? blogs[name] : null
    const redirect = blog?.redirect?.[path]
    if (redirect) {
      res.writeHead(redirect[1], { location: redirect[0] })
      return res.end()
    }
    const status = blog?.status?.[path]
    const found = blog && !status && page(name, blog, path)
    if (!found) {
      res.writeHead(status || 404)
      return res.end()
    }
    res.writeHead(200, { 'content-type': `${found[0]}; charset=utf-8` })
    res.end(found[1])
  }

  return {
    blogs,
    hits,
    hitsFor: name => hits.filter(hit => hit.startsWith(`${domain(name)}/`)),
    domain,
    home,
    feed,
    post: postUrl,
    // a browser holds keep-alive connections open, and close waits for every
    // one: cut them, or the first test hangs on its way out
    close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections() })
  }
}
