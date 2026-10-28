/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests are JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const src = path.join(root, 'src')
const rel = (filename) => path.relative(root, filename).replaceAll('\\', '/')

function collect(directory, output = []) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filename = path.join(directory, entry.name)
    if (entry.isDirectory()) collect(filename, output)
    else if (/\.(ts|tsx)$/.test(entry.name)) output.push(filename)
  }
  return output
}

const files = collect(src)
const fileSet = new Set(files)

function resolveRelative(from, specifier) {
  if (!specifier.startsWith('.')) return null
  const base = path.resolve(path.dirname(from), specifier)
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx')
  ])
    if (fileSet.has(candidate)) return candidate
  return null
}

const graph = new Map()
const specsByFile = new Map()
for (const filename of files) {
  const source = ts.createSourceFile(
    filename,
    fs.readFileSync(filename, 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
  const specs = new Set()
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    )
      specs.add(node.moduleSpecifier.text)
    if (
      ts.isCallExpression(node) &&
      ((node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])) ||
        (ts.isIdentifier(node.expression) &&
          node.expression.text === 'require' &&
          node.arguments[0] &&
          ts.isStringLiteral(node.arguments[0])))
    )
      specs.add(node.arguments[0].text)
    ts.forEachChild(node, visit)
  }
  visit(source)
  specsByFile.set(filename, specs)
  graph.set(
    filename,
    [...specs].map((specifier) => resolveRelative(filename, specifier)).filter(Boolean)
  )
}

const entries = ['src/main/index.ts', 'src/preload/index.ts', 'src/renderer/src/main.tsx'].map(
  (filename) => path.join(root, filename)
)
const reachable = new Set()
const pending = [...entries]
while (pending.length) {
  const filename = pending.pop()
  if (reachable.has(filename)) continue
  reachable.add(filename)
  for (const dependency of graph.get(filename) ?? []) pending.push(dependency)
}

test('every value source file is reachable from a production entry', () => {
  const orphans = files
    .filter((filename) => !filename.endsWith('.d.ts') && !reachable.has(filename))
    .map(rel)
  assert.deepEqual(
    orphans,
    [],
    `Add an import or delete these orphan files:\n${orphans.join('\n')}`
  )
})

const rendererRoot = path.join(src, 'renderer')
const mainRoot = path.join(src, 'main')
const sharedRoot = path.join(src, 'shared')
const preloadRoot = path.join(src, 'preload')

test('process boundaries keep shared, preload, main and renderer import directions', () => {
  const violations = []
  for (const filename of files) {
    const specs = [...(specsByFile.get(filename) ?? [])]
    const inside = (directory) => filename.startsWith(directory)
    for (const specifier of specs) {
      const resolved = resolveRelative(filename, specifier)
      if (
        inside(sharedRoot) &&
        ((resolved && !resolved.startsWith(sharedRoot)) ||
          /^(electron|react|react-dom|node:)/.test(specifier))
      )
        violations.push(`${rel(filename)} -> ${specifier} (shared must stay pure)`)
      if (
        inside(preloadRoot) &&
        ((resolved && !resolved.startsWith(sharedRoot) && !resolved.startsWith(preloadRoot)) ||
          (!specifier.startsWith('.') && !['electron'].includes(specifier)))
      )
        violations.push(`${rel(filename)} -> ${specifier} (preload may use electron/shared only)`)
      if (
        inside(mainRoot) &&
        ((resolved && resolved.startsWith(rendererRoot)) || specifier.startsWith('../../renderer'))
      )
        violations.push(`${rel(filename)} -> ${specifier} (main must not import renderer)`)
      if (
        inside(rendererRoot) &&
        (specifier === 'electron' ||
          specifier.startsWith('node:') ||
          (resolved && resolved.startsWith(mainRoot)))
      )
        violations.push(`${rel(filename)} -> ${specifier} (renderer may use window.api only)`)
    }
  }
  assert.deepEqual(violations, [], `Fix process-boundary imports:\n${violations.join('\n')}`)
})

function channels(text, pattern) {
  return [...text.matchAll(pattern)].map((match) => match[1])
}

test('preload and main expose the same explicit IPC channel set', () => {
  const preload = fs.readFileSync(path.join(src, 'preload/index.ts'), 'utf8')
  const main = fs.readFileSync(path.join(mainRoot, 'index.ts'), 'utf8')
  const preloadChannels = new Set([
    ...channels(preload, /ipcRenderer\.invoke\(\s*'([^']+)'/g),
    ...channels(preload, /ipcRenderer\.send\(\s*'([^']+)'/g)
  ])
  const mainHandlers = channels(main, /ipcMain\.handle\(\s*'([^']+)'/g)
  const mainListeners = channels(main, /ipcMain\.on\(\s*'([^']+)'/g)
  const mainChannels = new Set([...mainHandlers, ...mainListeners])

  assert.equal(new Set(mainHandlers).size, mainHandlers.length, 'duplicate ipcMain.handle channel')
  assert.equal(new Set(mainListeners).size, mainListeners.length, 'duplicate ipcMain.on channel')
  assert.deepEqual(
    [...preloadChannels].filter((channel) => !mainChannels.has(channel)).sort(),
    [],
    'Preload exposes a channel the main process never handles'
  )
  assert.deepEqual(
    [...mainChannels].filter((channel) => !preloadChannels.has(channel)).sort(),
    [],
    'Main handles a channel the preload never exposes'
  )

  const cleanup = main.match(/for \(const channel of \[([\s\S]*?)\]\)/)
  assert.ok(cleanup, 'Main process cleanup channel list is missing')
  const cleanupChannels = new Set(channels(cleanup[1], /'([^']+)'/g))
  assert.deepEqual(
    [...new Set(mainHandlers)].filter((channel) => !cleanupChannels.has(channel)).sort(),
    [],
    'Every ipcMain.handle channel must be removed in the closed cleanup list'
  )
  assert.deepEqual(
    [...cleanupChannels].filter((channel) => !mainHandlers.includes(channel)).sort(),
    [],
    'Cleanup removes a channel that is no longer handled'
  )
})
