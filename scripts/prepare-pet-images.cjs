/* eslint @typescript-eslint/no-require-imports: "off", @typescript-eslint/explicit-function-return-type: "off" -- Standalone image preprocessing. */
const fs = require('node:fs')
const path = require('node:path')

// Segment boundary-connected background, never all white pixels globally.
function matteForeground(bitmap, width, height, options = {}) {
  const threshold = options.threshold ?? 235
  const protect = options.protect
  const count = width * height
  if (bitmap.length !== count * 4) throw new Error('Invalid BGRA bitmap size')
  const background = new Uint8Array(count)
  const queue = new Int32Array(count)
  let read = 0,
    write = 0
  const enqueue = (index) => {
    if (background[index] || protect?.[index]) return
    const offset = index * 4
    const b = bitmap[offset],
      g = bitmap[offset + 1],
      r = bitmap[offset + 2]
    if (Math.min(r, g, b) < threshold || Math.max(r, g, b) - Math.min(r, g, b) > 22) return
    background[index] = 1
    queue[write++] = index
  }
  for (let x = 0; x < width; x++) {
    enqueue(x)
    enqueue((height - 1) * width + x)
  }
  for (let y = 0; y < height; y++) {
    enqueue(y * width)
    enqueue(y * width + width - 1)
  }
  for (const [x, y] of options.backgroundSeeds ?? []) {
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || y < 0 || x >= width || y >= height)
      throw new Error('Background seed outside image')
    enqueue(y * width + x)
  }
  while (read < write) {
    const index = queue[read++]
    const x = index % width
    if (x) enqueue(index - 1)
    if (x < width - 1) enqueue(index + 1)
    if (index >= width) enqueue(index - width)
    if (index < count - width) enqueue(index + width)
  }
  const output = Buffer.from(bitmap)
  for (let i = 0; i < count; i++) if (background[i]) output.fill(0, i * 4, i * 4 + 4)
  return { bitmap: output, backgroundPixels: write, foregroundPixels: count - write }
}

module.exports = { matteForeground }

if (
  require.main === module ||
  (process.versions.electron && process.argv.some((arg) => path.resolve(arg) === __filename))
) {
  if (!process.versions.electron) {
    const env = { ...process.env }
    delete env.ELECTRON_RUN_AS_NODE
    const result = require('node:child_process').spawnSync(
      require('electron'),
      [__filename, ...process.argv.slice(2)],
      {
        env,
        stdio: 'inherit',
        windowsHide: true,
        timeout: 30000
      }
    )
    if (result.error) console.error(result.error.message)
    process.exit(result.status ?? 1)
  }
  const { app, nativeImage } = require('electron')
  const root = path.resolve(__dirname, '..')
  const args = process.argv.slice(2)
  const argument = (name, fallback) => {
    const index = args.indexOf(name)
    if (index < 0) return fallback
    if (!args[index + 1] || args[index + 1].startsWith('--'))
      throw new Error(`Missing ${name} argument`)
    return args[index + 1]
  }
  const profile = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'deepseek-pet-matte-'))
  app.setPath('userData', profile)
  app.whenReady().then(() => {
    try {
      const outputDirectory = path.resolve(
        argument('--output', path.join(root, 'resources/transparent'))
      )
      const threshold = Number(argument('--threshold', '235'))
      if (!Number.isInteger(threshold) || threshold < 200 || threshold > 254)
        throw new Error('Threshold must be 200-254')
      const configPath = argument('--config', path.join(__dirname, 'pet-matte.config.json'))
      const config = configPath ? JSON.parse(fs.readFileSync(path.resolve(configPath), 'utf8')) : {}
      const report = []
      const preview = Buffer.alloc(960 * 960 * 4, 255)
      fs.mkdirSync(outputDirectory, { recursive: true })
      for (const [row, name] of ['normal', 'happy', 'tired'].entries()) {
        const input = path.join(root, 'resources', `${name}.png`)
        const output = path.join(outputDirectory, `${name}.png`)
        if (path.resolve(output) === path.resolve(input))
          throw new Error('Original images must not be overwritten')
        const original = nativeImage.createFromPath(input)
        if (original.isEmpty()) throw new Error(`Cannot decode ${name}`)
        const { width, height } = original.getSize()
        const settings = config[name] ?? {}
        let protect
        if (settings.protectMask) {
          const mask = nativeImage.createFromPath(
            path.resolve(path.dirname(configPath), settings.protectMask)
          )
          if (mask.isEmpty() || mask.getSize().width !== width || mask.getSize().height !== height)
            throw new Error('Protection mask must match original dimensions')
          const pixels = mask.toBitmap()
          protect = Uint8Array.from({ length: width * height }, (_, i) =>
            pixels[i * 4 + 3] > 0 && Math.max(...pixels.subarray(i * 4, i * 4 + 3)) >= 128 ? 1 : 0
          )
        }
        const result = matteForeground(original.toBitmap(), width, height, {
          threshold,
          protect,
          backgroundSeeds: settings.backgroundSeeds
        })
        const cutout = nativeImage.createFromBitmap(result.bitmap, { width, height })
        fs.writeFileSync(output, cutout.toPNG())
        // Opaque contact sheet: original, cutout on dark, cutout on checkerboard.
        for (let col = 0; col < 3; col++) {
          const pixels = (col === 0 ? original : cutout)
            .resize({ width: 320, height: 320 })
            .toBitmap()
          for (let y = 0; y < 320; y++)
            for (let x = 0; x < 320; x++) {
              const from = (y * 320 + x) * 4,
                to = ((row * 320 + y) * 960 + col * 320 + x) * 4
              const alpha = pixels[from + 3] / 255
              const base = col === 1 ? 32 : ((x >> 4) + (y >> 4)) % 2 ? 180 : 232
              for (let c = 0; c < 3; c++)
                preview[to + c] = Math.min(255, Math.round(pixels[from + c] + base * (1 - alpha)))
            }
        }
        report.push({
          name,
          input,
          output,
          width,
          height,
          backgroundPixels: result.backgroundPixels,
          foregroundPixels: result.foregroundPixels
        })
      }
      const previewPath = path.join(profile, 'contact-sheet.png')
      fs.writeFileSync(
        previewPath,
        nativeImage.createFromBitmap(preview, { width: 960, height: 960 }).toPNG()
      )
      console.log(JSON.stringify({ report, preview: previewPath }, null, 2))
      app.exit(0)
    } catch (error) {
      console.error(error.message)
      app.exit(1)
    }
  })
}
