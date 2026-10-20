/* eslint @typescript-eslint/explicit-function-return-type: "off" -- Node tests use JavaScript. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { matteForeground } = createRequire(import.meta.url)('../scripts/prepare-pet-images.cjs')

for (const name of ['sleep', 'angry']) {
  test(`${name} sprite preserves original dimensions and is saved separately as an RGBA PNG`, () => {
    const original = readFileSync(new URL(`../resources/${name}.png`, import.meta.url))
    const output = readFileSync(new URL(`../resources/transparent/${name}.png`, import.meta.url))
    assert.deepEqual(output.subarray(0, 8), Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    assert.equal(output.readUInt32BE(16), original.readUInt32BE(16))
    assert.equal(output.readUInt32BE(20), original.readUInt32BE(20))
    assert.equal(output[24], 8, '8-bit samples')
    assert.equal(output[25], 6, 'RGBA color type with actual alpha channel')
    assert.notDeepEqual(original, output)
  })
}

test('matte preserves enclosed whites and disconnected colored decorations', () => {
  const bitmap = Buffer.alloc(9 * 9 * 4, 255)
  const paint = (x, y) => bitmap.set([180, 50, 20, 255], (y * 9 + x) * 4)
  for (let i = 2; i <= 6; i++) {
    paint(i, 2)
    paint(i, 6)
    paint(2, i)
    paint(6, i)
  }
  paint(0, 7)
  const original = Buffer.from(bitmap)
  const result = matteForeground(bitmap, 9, 9)
  assert.equal(result.bitmap[3], 0)
  assert.deepEqual(
    [...result.bitmap.subarray((4 * 9 + 4) * 4, (4 * 9 + 4) * 4 + 4)],
    [255, 255, 255, 255]
  )
  assert.equal(result.bitmap[7 * 9 * 4 + 3], 255)
  assert.deepEqual(bitmap, original)
})

test('background seeds open enclosed gaps; protection masks preserve white foreground', () => {
  const bitmap = Buffer.alloc(5 * 5 * 4, 255)
  for (const i of [6, 7, 8, 11, 13, 16, 17, 18]) bitmap.set([0, 0, 200, 255], i * 4)
  const protect = new Uint8Array(25)
  protect[0] = 1
  const result = matteForeground(bitmap, 5, 5, { protect, backgroundSeeds: [[2, 2]] })
  assert.equal(result.bitmap[3], 255)
  assert.equal(result.bitmap[12 * 4 + 3], 0)
  assert.throws(() => matteForeground(bitmap, 5, 5, { backgroundSeeds: [[-1, 0]] }))
})
