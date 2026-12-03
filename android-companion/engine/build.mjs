import { readFile, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { fetchLatestWaWebVersion } from '@oxidezap/baileyrs/lib/Utils/generics.js'

const release = await fetchLatestWaWebVersion({ signal: AbortSignal.timeout(10000) })
if (!release.isLatest || release.version.length !== 3 || !release.version.every(n => Number.isSafeInteger(n) && n > 0)) {
  throw new Error('Public WhatsApp Web revision unavailable')
}
const output = new URL('../app/build/generated/engine/', import.meta.url)
await mkdir(output, { recursive: true })
await build({
  entryPoints: [fileURLToPath(new URL('./entry.mjs', import.meta.url))],
  outfile: fileURLToPath(new URL('engine.js', output)),
  bundle: true,
  minify: true,
  platform: 'browser',
  format: 'iife',
  target: 'chrome100',
  loader: { '.wasm': 'binary' },
  define: { __WA_VERSION__: JSON.stringify(release.version) },
  plugins: [{
    name: 'host-only-media',
    setup(builder) {
      builder.onLoad({ filter: /[\\/]node-media\.js$/ }, async args => {
        if (!args.path.includes('baileyrs')) return
        const source = await readFile(args.path, 'utf8')
        const marker = source.indexOf('const nodeProcess = globalThis.process;')
        if (marker < 0) throw new Error('Unsupported baileyrs media module')
        return { contents: source.slice(0, marker), loader: 'js' }
      })
    },
  }],
})
console.log('Embedded WhatsApp Web revision ' + release.version.join('.'))
