import { build } from 'esbuild'
import { mkdir, rm, writeFile, readFile } from 'node:fs/promises'
await mkdir('dist', { recursive: true })
await rm('lib/authorize', { force: true })
await mkdir('lib', { recursive: true })
const shared = { bundle: true, metafile: true, legalComments: 'eof', logLevel: 'info', target: 'es2023' }
const server = await build({
  ...shared,
  platform: 'node',
  format: 'esm',
  entryPoints: ['src/index.ts'],
  outfile: 'lib/index.js',
  banner: {
    js: "import {createRequire as nodeRequireFactory} from 'node:module';const require=nodeRequireFactory(import.meta.url);",
  },
  loader: { '.md': 'text' },
})
const worker = await build({
  ...shared,
  platform: 'node',
  format: 'esm',
  entryPoints: ['src/research/worker.ts'],
  outfile: 'lib/research-worker.js',
  banner: {
    js: "import {createRequire as nodeRequireFactory} from 'node:module';const require=nodeRequireFactory(import.meta.url);",
  },
})
const client = await build({
  ...shared,
  platform: 'browser',
  format: 'cjs',
  entryPoints: ['src/client/index.tsx'],
  outfile: 'lib/client.js',
  external: ['react', 'react-dom'],
  loader: { '.css': 'text' },
  banner: {
    js: 'window.__ModuleLoader__.load({id:"dsh-crypto-assistant",factory:require=>{var module={exports:{}},exports=module.exports;',
  },
  footer: { js: 'return module.exports;}});' },
})
const names = new Set(
  [
    ...Object.keys(server.metafile.inputs),
    ...Object.keys(client.metafile.inputs),
    ...Object.keys(worker.metafile.inputs),
  ]
    .filter((s) => s.startsWith('node_modules/'))
    .map((s) =>
      s
        .split('/')
        .slice(1, s.startsWith('node_modules/@') ? 3 : 2)
        .join('/'),
    ),
)
let notices = ''
for (const name of [...names].sort()) {
  const dir = 'node_modules/' + name + '/'
  const pkg = JSON.parse(await readFile(dir + 'package.json', 'utf8').catch(() => '{}'))
  notices += '\n## ' + name + ' ' + (pkg.version || '') + ' ' + (pkg.license || '') + '\n'
  for (const file of [
    'LICENSE',
    'LICENSE.md',
    'LICENSE.txt',
    'LICENSE-MIT',
    'LICENSE-MIT.txt',
    'license',
    'License',
    'LICENSE-MIT.md',
  ]) {
    const t = await readFile(dir + file, 'utf8').catch(() => '')
    if (t) {
      notices += t + '\n'
      break
    }
  }
}
await writeFile('lib/third-party.txt', notices)
