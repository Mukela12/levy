// Structural regression guards; browser geometry checks remain necessary.
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
const read = path => fs.readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('topbar contains no account avatar or jurisdiction status decoration', () => {
  const header = read('components/canopy/shell.tsx').split('<header className="cp-topbar">')[1].split('</header>')[0]
  assert.ok(!header.includes('/profile'))
  assert.ok(!header.includes('cp-jurisdiction'))
  assert.ok(!header.includes('cp-status-dot'))
})
test('welcome defaults to focus and has no redundant attachment action', () => {
  const source = read('components/canopy/welcome-scene.tsx')
  assert.match(source, /\[focusHidden, setFocusHidden\] = useState\(false\)/)
  // The suggestion block folds while drafting instead of unmounting, so the
  // composer never jumps; it must be inert while collapsed.
  assert.match(source, /cp-welcome-below' \+ \(hasDraft \? ' is-collapsed'/)
  assert.match(source, /inert=\{hasDraft \? true : undefined\}/)
  assert.match(source, /!focusHidden \? <InFocus/)
  assert.ok(!source.includes('Add a document'))
  assert.ok(!source.includes('onAddDocument'))
})
test('latest-response clearance follows content height, not a negative top offset', () => {
  const css = read('styles/canopy.css')
  const rule = css.match(/\.cp-jump-latest \{([^}]+)\}/)[1]
  assert.match(rule, /bottom: calc\(100% \+ 10px\)/)
  assert.ok(!rule.includes('top:'))
  assert.match(css, /\.cp-harness-foot \{ display: none; \}/)
})
test('legislation keeps its canonical server route and ungated content', () => {
  assert.match(read('app/acts/page.web.tsx'), /<ActsDirectory acts=\{acts\}>/)
  const shell = read('components/canopy/acts-shell.tsx')
  assert.ok(!shell.includes('if (!user)'))
  assert.match(shell, /<CanopyShell>\{children\}<\/CanopyShell>/)
})

test('the rewritten root counts as the chat route, not a workspace page', () => {
  // next.config.ts serves /chat at "/", so usePathname reports "/". Branching
  // on the raw path shipped twice: workspace styling on the welcome, then an
  // onboarding tour that never opened for new visitors. Both components must
  // route through the one hook that normalises it.
  const hook = read('lib/use-canonical-path.ts')
  assert.match(hook, /path === '\/' \? '\/chat' : path/)
  for (const f of ['components/canopy/shell.tsx', 'components/onboarding/onboarding-tour.tsx']) {
    const src = read(f)
    assert.match(src, /useCanonicalPath\(\)/, f)
    assert.ok(!/usePathname\(\)/.test(src), f + ' must not branch on the raw path')
  }
})

test('past chats are never hidden on short screens', () => {
  // canopy.css hid .cp-nav-history under max-height: 660px from 14 Sep to
  // 5 Oct 2026. That rule also reached the phone menu, so on most Android
  // phones and 1366x768 laptops every past chat looked deleted.
  const css = read('styles/canopy.css').replace(/\/\*[\s\S]*?\*\//g, '')
  for (const m of css.matchAll(/@media[^{]*\{((?:[^{}]*\{[^}]*\})*)[^{}]*\}/g)) {
    for (const r of m[1].matchAll(/([^{}]*)\{([^}]*)\}/g)) {
      // The list itself, not a control inside one of its rows.
      const list = r[1].split(',').some((sel) => /\.cp-nav-history$/.test(sel.trim()))
      if (list && !r[1].includes('cp-rail')) {
        assert.ok(!/display:\s*none/.test(r[2]), `${m[0].slice(0, 60)} hides the chat list`)
      }
    }
  }
})

test('the menu and the past chats share one scroll area, so the chats are never left a one-row strip', () => {
  // 14 Dec 2026: eight menu links left Recent about one row on a 13-inch laptop,
  // and only that strip scrolled. Measured after the change, with 20 chats:
  // 6 rows in view at 1512x828, 7 at 1920x1000, 6 in the phone menu at 375x812.
  const shell = read('components/canopy/shell.tsx')
  assert.equal(shell.match(/<div className="cp-nav-scroll">\s*\{links\}\s*\{history\}\s*<\/div>/g)?.length, 2)
  const css = read('styles/canopy.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const rule = (sel) => css.split('\n').find((l) => l.startsWith(sel + ' {')) ?? ''
  assert.match(rule('.cp-nav-scroll'), /flex: 1 1 0/)
  assert.match(rule('.cp-nav-scroll'), /min-height: 180px/)
  assert.match(rule('.cp-nav-scroll'), /overflow-y: auto/)
  // The chat list itself no longer scrolls or caps its height on the web.
  assert.ok(!/overflow|max-height/.test(rule('.cp-nav-history')))
  assert.ok(!/\.cp-sheet \.cp-nav-history \{[^}]*max-height: \d/.test(css))
  // One line a chat, and a phone row a finger can hit.
  assert.match(rule('.cp-nav-history-row'), /min-height: 34px/)
  assert.match(rule('.cp-sheet .cp-nav-history-row'), /min-height: 44px/)
  // The phone menu sets its links two to a row.
  assert.match(rule('.cp-sheet .cp-nav-links'), /grid-template-columns: 1fr 1fr/)
})
