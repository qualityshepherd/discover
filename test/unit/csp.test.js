import { unit as test } from '../testpup.js'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { THEME_INIT_SCRIPT_HASH } from '../../worker/index.js'

// The CSP allows the inline theme-init script by hash instead of an
// external file (it has to run before paint, so it can't wait on a
// network request). If anyone edits the snippet - even a single
// character - without updating THEME_INIT_SCRIPT_HASH, the real CSP
// silently starts blocking it and every page flashes the wrong theme on
// load. This fails loudly instead.
const PAGES = ['assets/404.html', 'assets/about/index.html', 'assets/discover/index.html']

const extractThemeScript = (path) => {
  const html = readFileSync(path, 'utf8')
  const match = html.match(/<script>(document\.documentElement\.dataset\.theme[^<]*)<\/script>/)
  return match ? match[1] : null
}

const hashOf = (text) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`

test('CSP: theme-init script is byte-identical on every page that has it', t => {
  const snippets = PAGES.map(page => extractThemeScript(page))
  for (const [i, snippet] of snippets.entries()) t.ok(snippet, `missing theme-init script in ${PAGES[i]}`)
  for (const snippet of snippets.slice(1)) t.is(snippet, snippets[0])
})

test('CSP: THEME_INIT_SCRIPT_HASH matches the actual script content', t => {
  const snippet = extractThemeScript('assets/404.html')
  t.is(hashOf(snippet), THEME_INIT_SCRIPT_HASH)
})
