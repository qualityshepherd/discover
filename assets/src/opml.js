// a list of feeds as an opml file any reader imports: the server's
// playlist downloads and the page's filtered ones are the same file
const xmlAttr = text => String(text || '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export const opmlDoc = feeds => {
  const outlines = feeds.map(({ title, url }) => `    <outline type="rss" text="${xmlAttr(title)}" xmlUrl="${xmlAttr(url)}"/>`).join('\n')
  return `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="1.0">\n  <head><title>discover</title></head>\n  <body>\n${outlines}\n  </body>\n</opml>`
}
