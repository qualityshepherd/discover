import { unit as test } from '../testpup.js'
import { sanitizeContent, stripHtml, linkifyHashtags, linkifyMentions, processContent, blurb, extractFirstImage, authorName, sourceLabel } from '../../assets/src/feedRules.js'

// stripHtml — titles only

test('stripHtml: strips all tags', t => {
  t.is(stripHtml('<a href="https://example.com"><strong>link</strong></a>'), 'link')
})

// block tags end words, inline tags don't (Daily Medieval, FossilHuntress)
test('stripHtml: paragraphs and headings keep a space between them', t => {
  t.is(stripHtml('<p>Lombard soldiers.</p><p>Estimates vary</p>'), 'Lombard soldiers. Estimates vary')
  t.is(stripHtml('<h2>Ancient Hot Springs</h2><p>The early history</p>'), 'Ancient Hot Springs The early history')
  t.is(stripHtml('one<br>two<br/>three'), 'one two three')
  t.is(stripHtml('<ul><li>a</li><li>b</li></ul>'), 'a b')
})

test('stripHtml: inline tags do not split a word', t => {
  t.is(stripHtml('<b>un</b>believable <em>so</em><a href="https://x.test">on</a>'), 'unbelievable soon')
})

// seangoedecke: "existing models1 are"
test('stripHtml: footnote refs are dropped', t => {
  t.is(stripHtml('existing models<sup id="fnref:1" role="doc-noteref"><a href="#fn:1" class="footnote">1</a></sup> are'), 'existing models are')
  t.is(stripHtml('almost<sup class="footnote-ref"><a href="#fn2" id="fnref2">[2]</a></sup> all'), 'almost all')
})

test('stripHtml: a real superscript stays', t => {
  t.is(stripHtml('E = mc<sup>2</sup>'), 'E = mc2')
})

// wordpress/jetpack: escaped html inside an attribute decodes to a > in the quotes
const WP_IMG = '<p><img data-image-description="&lt;p&gt;Artwork by Omer Mosseri&lt;/p&gt;" class="size-medium" src="https://i0.wp.com/a.png?ssl=1" /></p><p>Heith returns.</p>'

test('stripHtml: > inside a quoted attribute does not end the tag', t => {
  t.is(stripHtml(WP_IMG), 'Heith returns.')
})

test('extractFirstImage: finds src past a quoted attribute holding html', t => {
  t.is(extractFirstImage(WP_IMG), 'https://i0.wp.com/a.png?ssl=1')
})

test('stripHtml: strips HTML comments', t => {
  t.is(stripHtml('<!-- comment -->text'), 'text')
})

test('stripHtml: decodes named entities', t => {
  t.ok(stripHtml('hello &amp; world').includes('hello & world'))
})

test('stripHtml: decodes &#39; to apostrophe', t => {
  t.is(stripHtml('it&#39;s'), "it's")
})

test('stripHtml: returns empty string for falsy', t => {
  t.is(stripHtml(null), '')
  t.is(stripHtml(''), '')
})

// sanitizeContent

test('sanitizeContent: preserves paragraph structure', t => {
  const result = sanitizeContent('<p>hello</p><p>world</p>')
  t.ok(result.includes('<p>hello</p>'))
  t.ok(result.includes('<p>world</p>'))
})

test('sanitizeContent: keeps safe <a> tags with target and rel', t => {
  const result = sanitizeContent('<a href="https://example.com">link</a>')
  t.ok(result.includes('href="https://example.com"'))
  t.ok(result.includes('target="_blank"'))
  // authors should see discover in their referrers
  t.ok(result.includes('rel="noopener"'))
  t.falsy(result.includes('noreferrer'))
})

test('sanitizeContent: strips javascript: links but keeps inner text', t => {
  const result = sanitizeContent('<a href="javascript:alert(1)">click</a>')
  t.falsy(result.includes('javascript:'))
  t.ok(result.includes('click'))
})

test('sanitizeContent: strips on* event attributes', t => {
  const result = sanitizeContent('<p onclick="alert(1)">hello</p>')
  t.falsy(result.includes('onclick'))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips HTML comments', t => {
  const result = sanitizeContent('<!-- SC_OFF --><p>hello</p><!-- SC_ON -->')
  t.falsy(result.includes('SC_OFF'))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips script tags', t => {
  const result = sanitizeContent('<script>alert(1)</script>hello')
  t.falsy(result.includes('script'))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips style tags', t => {
  const result = sanitizeContent('<style>.x{color:red}</style>hello')
  t.falsy(result.includes('style'))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips <u> tags but keeps content', t => {
  const result = sanitizeContent('<p>this is <u>underlined</u> text</p>')
  t.falsy(result.includes('<u>'))
  t.ok(result.includes('underlined'))
})

test('sanitizeContent: strips <ins> tags but keeps content', t => {
  const result = sanitizeContent('<p>this is <ins>inserted</ins> text</p>')
  t.falsy(result.includes('<ins>'))
  t.ok(result.includes('inserted'))
})

test('sanitizeContent: strips inline style attributes', t => {
  const result = sanitizeContent('<p style="color:red;display:none">hello</p>')
  t.falsy(result.includes('style='))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips form, input, button, select, textarea', t => {
  const result = sanitizeContent('<form><input type="text"><button>go</button><select><option>x</option></select></form>')
  t.falsy(result.includes('<form'))
  t.falsy(result.includes('<input'))
  t.falsy(result.includes('<button'))
  t.falsy(result.includes('<select'))
})

test('sanitizeContent: strips <base> tag', t => {
  const result = sanitizeContent('<base href="https://evil.com"><p>hello</p>')
  t.falsy(result.includes('<base'))
  t.ok(result.includes('hello'))
})

// geoffreylitt.com's feed ships a redirect page as a post
test('sanitizeContent: strips meta refresh and link tags', t => {
  const html = "<!DOCTYPE html> <html> <head> <meta charset='utf-8'> <meta content='0; url=https://www.inkandswitch.com/essay/malleable-software/' http-equiv='refresh'> <link rel='stylesheet' href='https://x.com/a.css'> <title>Redirecting…</title> </head> <body> <p> This essay lives at <a href='https://www.inkandswitch.com/essay/malleable-software/'>Ink & Switch.</a> </p> </body> </html>"
  const result = sanitizeContent(html)
  t.falsy(/<meta/i.test(result))
  t.falsy(/<link/i.test(result))
  t.ok(result.includes('This essay lives at'))
})

test('sanitizeContent: strips <object> and <embed>', t => {
  const result = sanitizeContent('<object data="x.swf"></object><embed src="y.swf"><p>hello</p>')
  t.falsy(result.includes('<object'))
  t.falsy(result.includes('<embed'))
  t.ok(result.includes('hello'))
})

test('sanitizeContent: strips <marquee> and <blink> but keeps content', t => {
  const result = sanitizeContent('<marquee>scrolling</marquee> and <blink>blinking</blink>')
  t.falsy(result.includes('<marquee'))
  t.falsy(result.includes('<blink'))
  t.ok(result.includes('scrolling'))
  t.ok(result.includes('blinking'))
})

test('sanitizeContent: decodes &#39; to apostrophe', t => {
  t.ok(sanitizeContent('it&#39;s fine').includes("it's fine"))
})

test('sanitizeContent: decodes &amp;', t => {
  t.ok(sanitizeContent('hello &amp; world').includes('hello & world'))
})

test('sanitizeContent: decodes numeric entities', t => {
  t.ok(sanitizeContent('&#65;').includes('A'))
})

test('sanitizeContent: linkifies bare https URLs', t => {
  const result = sanitizeContent('check out https://example.com today')
  t.ok(result.includes('<a href="https://example.com"'))
  t.ok(result.includes('target="_blank"'))
})

test('sanitizeContent: does not double-linkify existing links', t => {
  const result = sanitizeContent('<a href="https://example.com">https://example.com</a>')
  t.is((result.match(/<a /g) || []).length, 1)
})

test('sanitizeContent: handles Reddit SC_OFF markup', t => {
  const result = sanitizeContent('<!-- SC_OFF --><div class="md"><p>Is there a list?</p></div><!-- SC_ON --> &#32; submitted by &#32; <a href="https://reddit.com/user/Brannig">/u/Brannig</a>')
  t.falsy(result.includes('SC_OFF'))
  t.ok(result.includes('Is there a list?'))
  t.ok(result.includes('/u/Brannig'))
  t.ok(result.includes('reddit.com'))
})

test('sanitizeContent: returns empty string for falsy', t => {
  t.is(sanitizeContent(null), '')
  t.is(sanitizeContent(''), '')
})

// linkifyHashtags

test('linkifyHashtags: linkifies bare hashtag with feed origin', t => {
  const result = linkifyHashtags('hello #fkr world', 'https://mastodon.social')
  t.ok(result.includes('href="https://mastodon.social/tags/fkr"'))
})

test('linkifyHashtags: linkifies bare hashtag without origin to local tag', t => {
  const result = linkifyHashtags('hello #fkr world')
  t.ok(result.includes('href="/tag?t=fkr"'))
})

test('linkifyHashtags: does not double-linkify already-linked hashtags', t => {
  const result = linkifyHashtags('<a href="https://mastodon.social/tags/fkr">#fkr</a>')
  t.is((result.match(/<a/g) || []).length, 1)
})

test('linkifyHashtags: handles multiple hashtags', t => {
  const result = linkifyHashtags('#fkr #osr #ttrpg', 'https://mastodon.social')
  t.ok(result.includes('/tags/fkr'))
  t.ok(result.includes('/tags/osr'))
  t.ok(result.includes('/tags/ttrpg'))
})

test('linkifyHashtags: returns empty string for falsy', t => {
  t.is(linkifyHashtags(null), '')
})

// linkifyMentions

test('linkifyMentions: linkifies fully qualified @user@instance', t => {
  const result = linkifyMentions('hey @wightbred@mastodon.social')
  t.ok(result.includes('href="https://mastodon.social/@wightbred"'))
})

test('linkifyMentions: linkifies bare @user with feed origin', t => {
  const result = linkifyMentions('hey @wightbred', 'https://mastodon.social')
  t.ok(result.includes('href="https://mastodon.social/@wightbred"'))
})

test('linkifyMentions: bare @user without origin stays as text', t => {
  const result = linkifyMentions('hey @wightbred')
  t.falsy(result.includes('<a'))
  t.ok(result.includes('@wightbred'))
})

test('linkifyMentions: does not double-linkify already-linked mentions', t => {
  const result = linkifyMentions('<a href="https://mastodon.social/@wightbred">@wightbred</a>')
  t.is((result.match(/<a/g) || []).length, 1)
})

test('linkifyMentions: fully qualified uses correct instance not feed origin', t => {
  const result = linkifyMentions('@wightbred@fosstodon.org', 'https://mastodon.social')
  t.ok(result.includes('fosstodon.org'))
  t.falsy(result.includes('mastodon.social'))
})

test('linkifyMentions: returns empty string for falsy', t => {
  t.is(linkifyMentions(null), '')
})

// processContent — full pipeline

test('processContent: sanitizes and linkifies hashtags and mentions', t => {
  const result = processContent(
    '<p>check out #fkr and @wightbred@mastodon.social</p>',
    'https://mastodon.social/user/brine/feed'
  )
  t.ok(result.includes('<p>'))
  t.ok(result.includes('/tags/fkr'))
  t.ok(result.includes('mastodon.social/@wightbred'))
})

test('processContent: preserves links and structure', t => {
  const result = processContent(
    '<p><a href="https://example.com">cool post</a></p> #fkr',
    'https://mastodon.social/feed'
  )
  t.ok(result.includes('href="https://example.com"'))
  t.ok(result.includes('/tags/fkr'))
  t.ok(result.includes('<p>'))
})

test('processContent: handles null feed url', t => {
  const result = processContent('<p>hello #fkr</p>', null)
  t.ok(result.includes('/tag?t=fkr'))
})

test('processContent: returns empty string for falsy', t => {
  t.is(processContent(null), '')
  t.is(processContent(''), '')
})

// blurb
test('blurb: returns plain text unchanged when under maxLen', t => {
  t.is(blurb('<p>hello world</p>'), 'hello world')
})

test('blurb: returns empty string for falsy', t => {
  t.is(blurb(null), '')
  t.is(blurb(''), '')
})

test('blurb: ends on sentence boundary when available', t => {
  const text = 'x'.repeat(350) + '. ' + 'x'.repeat(100)
  const result = blurb(`<p>${text}</p>`)
  t.ok(result.endsWith('.'))
  t.ok(result.length <= 420)
})

test('blurb: hard cuts with ellipsis when no sentence boundary in first half', t => {
  const result = blurb('<p>' + 'x'.repeat(500) + '</p>')
  t.ok(result.endsWith('…'))
  t.ok(result.length <= 421)
})

test('blurb: respects custom maxLen', t => {
  const result = blurb('<p>' + 'x'.repeat(200) + '</p>', 100)
  t.ok(result.endsWith('…'))
  t.ok(result.length <= 101)
})

// extractFirstImage
test('extractFirstImage: returns src of first https image', t => {
  const html = '<p>text</p><img src="https://example.com/pic.jpg" alt="x"><img src="https://example.com/other.jpg">'
  t.is(extractFirstImage(html), 'https://example.com/pic.jpg')
})

test('extractFirstImage: returns empty string when no image', t => {
  t.is(extractFirstImage('<p>no images here</p>'), '')
})

test('extractFirstImage: returns empty string for falsy', t => {
  t.is(extractFirstImage(null), '')
  t.is(extractFirstImage(''), '')
})

test('extractFirstImage: skips relative src images', t => {
  const html = '<img src="/local/image.jpg"><img src="https://example.com/remote.jpg">'
  t.is(extractFirstImage(html), 'https://example.com/remote.jpg')
})

// relative links and hashtags (brine.dev sends <a href="/tag?t=x" class="tag">)

test('sanitizeContent: resolves relative links against the post url', t => {
  const result = sanitizeContent('<p><a href="/tag?t=ack">#ack</a></p>', 'https://brine.dev/posts/the-void')
  t.ok(result.includes('href="https://brine.dev/tag?t=ack"'))
})

test('sanitizeContent: drops relative links when there is no base', t => {
  const result = sanitizeContent('<a href="/tag?t=ack">#ack</a>')
  t.falsy(result.includes('<a'))
  t.ok(result.includes('#ack'))
})

test('sanitizeContent: relative javascript: still blocked with a base', t => {
  const result = sanitizeContent('<a href="javascript:alert(1)">x</a>', 'https://brine.dev/')
  t.falsy(result.includes('javascript:'))
})

test('processContent: site tag links survive, both of them', t => {
  const html = '<p><a href="/tag?t=ping" class="tag">#ping</a> <a href="/tag?t=ack" class="tag">#ack</a></p>'
  const result = processContent(html, 'https://brine.dev/feed.xml', 'https://brine.dev/posts/the-void')
  t.ok(result.includes('href="https://brine.dev/tag?t=ping"'))
  t.ok(result.includes('href="https://brine.dev/tag?t=ack"'))
  t.falsy(result.includes('/tags/'))
  t.is((result.match(/<a/g) || []).length, 2)
})

test('linkifyHashtags: hashtag at the start of a paragraph', t => {
  const result = linkifyHashtags('<p>#fkr rules</p>', 'https://mastodon.social')
  t.ok(result.includes('href="https://mastodon.social/tags/fkr"'))
})

test('linkifyHashtags: leaves code, entities and numbers alone', t => {
  const result = linkifyHashtags('<code>#fff</code> &#39; issue #42')
  t.falsy(result.includes('<a'))
})

test('sanitizeContent: resolves relative image src against the post url', t => {
  const result = sanitizeContent('<img src="/images/brine.jpg" alt="b">', 'https://brine.dev/posts/the-void')
  t.ok(result.includes('src="https://brine.dev/images/brine.jpg"'))
  t.ok(result.includes('alt="b"'))
})

test('sanitizeContent: resolves single-quoted and path-relative image src', t => {
  const result = sanitizeContent("<img src='cat.png'>", 'https://example.com/blog/post/')
  t.ok(result.includes('src="https://example.com/blog/post/cat.png"'))
})

test('sanitizeContent: drops relative images with no base, and data: images', t => {
  t.falsy(sanitizeContent('<img src="/x.jpg">').includes('<img'))
  t.falsy(sanitizeContent('<img src="data:image/png;base64,AAAA">', 'https://a.com/').includes('<img'))
})

test('sanitizeContent: lazy data-src is not mistaken for src', t => {
  const result = sanitizeContent('<img data-src="/lazy.jpg" src="https://a.com/real.jpg">', 'https://a.com/')
  t.ok(result.includes('src="https://a.com/real.jpg"'))
})

test('extractFirstImage: resolves relative src against the post url', t => {
  t.is(extractFirstImage('<p><img src="/images/brine.jpg"></p>', 'https://brine.dev/posts/x'), 'https://brine.dev/images/brine.jpg')
  t.is(extractFirstImage('<img src="/images/brine.jpg">'), '')
})

// author line: rss <author> is "email (Name)", and some feeds repeat their title

test('authorName: takes the name out of "email (Name)"', t => {
  t.is(authorName('hello@manuelmoreale.com (Manuel Moreale)'), 'Manuel Moreale')
  t.is(authorName('noreply@blogger.com (Daily Medieval)'), 'Daily Medieval')
})

test('authorName: a bare email is no name at all', t => {
  t.is(authorName('someone@example.com'), '')
})

test('authorName: plain names pass through', t => {
  t.is(authorName('  Will Ellwood '), 'Will Ellwood')
  t.is(authorName(''), '')
  t.is(authorName(null), '')
})

test('sourceLabel: author and feed once each', t => {
  t.is(sourceLabel('Bret Devereaux', 'A Collection of Unmitigated Pedantry'), 'Bret Devereaux · A Collection of Unmitigated Pedantry')
})

test('sourceLabel: same name twice shows once, ignoring case', t => {
  t.is(sourceLabel('FossilHuntress', 'FOSSIL HUNTRESS'), 'FossilHuntress')
  t.is(sourceLabel('DW Classical Music', 'DW Classical Music'), 'DW Classical Music')
})

test('sourceLabel: email author never reaches the page', t => {
  const label = sourceLabel('hello@manuelmoreale.com (Manuel Moreale)', 'Manuel Moreale — Everything Feed')
  t.is(label, 'Manuel Moreale · Manuel Moreale — Everything Feed')
  t.falsy(sourceLabel('x@y.com', 'Feed').includes('@'))
})

// hostile input - the regex blocklist this replaced let every one of these through

test('sanitizeContent: unquoted and slash-separated handlers never survive', t => {
  for (const html of ['<svg onload=alert(1)>', '<svg/onload=alert(1)>', '<details open ontoggle=alert(1)>x</details>', '<p onclick=alert(1)>hi</p>', '<img src="https://a.com/x.png" onerror=alert(1)>']) {
    const out = sanitizeContent(html, 'https://a.com/')
    t.falsy(/\son\w+=/i.test(out), `${html} -> ${out}`)
    t.falsy(/<svg/i.test(out), `${html} -> ${out}`)
  }
})

test('sanitizeContent: an escaped code sample in a real-markup post stays text', t => {
  const out = sanitizeContent('<p>try <code>&lt;svg onload=alert(1)&gt;</code></p>')
  t.ok(out.includes('<code>&lt;svg onload=alert(1)&gt;</code>'), out)
})

test('sanitizeContent: an entity-escaped feed is decoded once, its code samples stay text', t => {
  const out = sanitizeContent('&lt;p&gt;try &lt;code&gt;&amp;lt;b&amp;gt;&lt;/code&gt;&lt;/p&gt;')
  t.is(out, '<p>try <code>&lt;b&gt;</code></p>')
})

test('sanitizeContent: a double-escaped feed still gets its markup back', t => {
  t.is(sanitizeContent('&amp;lt;p&amp;gt;hi&amp;lt;/p&amp;gt;'), '<p>hi</p>')
})

test('sanitizeContent: a quote in an attribute cannot break out', t => {
  const out = sanitizeContent('<a href="https://a.com/x&quot; onclick=&quot;alert(1)">x</a><img alt=\'a"b onerror=x\' src="https://a.com/i.png">')
  t.falsy(/"\s*on\w+=/i.test(out), out)
})

test('sanitizeContent: stray angle brackets in text are escaped', t => {
  t.is(sanitizeContent('a < b and <img src=x onerror=alert(1)'), 'a &lt; b and &lt;img src=x onerror=alert(1)')
})

test('sanitizeContent: non-whitelisted iframes go, whitelisted ones stay', t => {
  t.falsy(sanitizeContent('<iframe src="https://evil.com/x"></iframe>').includes('iframe src'))
  t.ok(sanitizeContent('<iframe src="https://www.youtube.com/embed/abc" allowfullscreen></iframe>').includes('src="https://www.youtube.com/embed/abc"'))
})

test('sanitizeContent: headings become strong, styles and srcset are gone', t => {
  t.is(sanitizeContent('<h2 id="x" style="color:red">hi</h2>'), '<strong>hi</strong>')
  t.is(sanitizeContent('<img src="https://a.com/i.png" srcset="https://a.com/2x.png 2x" sizes="1px">'), '<img src="https://a.com/i.png" referrerpolicy="no-referrer">')
})

// "on youtube" in someone's prose once cost them every paragraph above it
test('sanitizeContent: a post saying "on youtube" keeps every paragraph', t => {
  const post = '<p>First thought.</p>\n<p>Second thought.</p>\n<p><em>remind me to rant about podcasts on youtube someday</em></p>\n<p>#tags</p>'
  const out = sanitizeContent(post)
  t.contains(out, 'First thought.')
  t.contains(out, 'Second thought.')
  t.contains(out, 'podcasts on youtube someday')
})

// some blogs refuse a picture when the referrer is another site (randomwire: 403)
test('processContent: every picture in a post loads without saying where from', t => {
  const html = processContent('<p><img src="https://randomwire.com/a.jpeg" alt="moor"></p><p>more: https://randomwire.com/b.jpeg</p>', 'https://randomwire.com/feed/')
  const images = html.match(/<img\b[^>]*>/g)
  t.is(images.length, 2)
  for (const image of images) t.contains(image, 'referrerpolicy="no-referrer"')
})
