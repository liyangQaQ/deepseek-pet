/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node test entry. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import Module, { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

const filename = fileURLToPath(
  new URL('../src/renderer/src/components/MessageContent.tsx', import.meta.url)
)
const mod = new Module(filename)
mod.filename = filename
mod.require = createRequire(import.meta.url)
mod._compile(
  ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX
    }
  }).outputText,
  filename
)
const render = (content, sourceIds = []) =>
  renderToStaticMarkup(createElement(mod.exports.MessageContent, { content, sourceIds }))

test('search reference badges are hidden for searched answers, outside code and mathematical lists', () => {
  const html = render(
    '综合结论【6】。补充说明[1]。\n数组 [1, 6]，第【6】题。\n`引用【6】`\n```txt\n保留[1]【6】\n```',
    [1, 6]
  )
  assert.ok(html.includes('综合结论。补充说明。'))
  assert.ok(html.includes('数组 [1, 6]，第【6】题。'))
  assert.ok(html.includes('<code>引用【6】</code>'))
  assert.ok(html.includes('保留[1]【6】'))
  assert.ok(render('普通内容【6】。').includes('【6】'))
  assert.equal(render('结论【99】。', [1]).includes('【99】'), false)
  assert.ok(render('年份【2026】。', [1]).includes('【2026】'))
})

test('Markdown stars become emphasis and bullets while arithmetic, code and unmatched stars remain', () => {
  const html = render('## 标题\n**重点** 与 *说明*\n* 第一项\n公式 2 * 3；a*b\n`x * y`\n孤立 *')
  assert.ok(html.includes('<strong>重点</strong>'))
  assert.ok(html.includes('<em>说明</em>'))
  assert.ok(render('一段*中文说明*内容。').includes('<em>中文说明</em>'))
  assert.ok(html.includes('• </span>第一项'))
  assert.ok(html.includes('2 * 3；a*b'))
  assert.ok(html.includes('<code>x * y</code>'))
  assert.ok(html.includes('孤立 *'))
  assert.equal(html.includes('**重点**'), false)
})

test('code fences and plain line breaks retain content; upstream HTML and URLs cannot execute or load resources', () => {
  const plain = '第一行\n第二行\n\n完整结尾🙂'
  assert.ok(render(plain).includes(plain))
  assert.ok(
    render('```js\nconst x = 2 * 3; // **literal**\n```').includes(
      '<pre><code>const x = 2 * 3; // **literal**</code></pre>'
    )
  )
  const html = render(
    '<img src="https://example.org/x" onerror="alert(1)">\n<script>alert(1)</script>\n![图](https://example.org/a)'
  )
  assert.equal(/<(img|script|iframe|a)\b/.test(html), false)
  assert.ok(html.includes('&lt;script&gt;'))
})
