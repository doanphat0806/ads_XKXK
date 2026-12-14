// Nen san file trong dist/assets thanh .br (brotli) va .gz sau khi build.
// Server tra thang file nen san -> nho hon gzip luc chay va khong ton CPU VPS cho moi request.
import { readdirSync, readFileSync, writeFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { brotliCompressSync, gzipSync, constants } from 'node:zlib'

// Khong dung import.meta.dirname de chay duoc ca Node < 20.11 tren VPS
const assetsDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist', 'assets')
const COMPRESSIBLE = /\.(js|css|svg|json|html)$/i
const MIN_SIZE = 1024

let rawTotal = 0
let brTotal = 0
for (const name of readdirSync(assetsDir)) {
  if (!COMPRESSIBLE.test(name)) continue
  const filePath = join(assetsDir, name)
  if (statSync(filePath).size < MIN_SIZE) continue
  const data = readFileSync(filePath)
  const br = brotliCompressSync(data, {
    params: {
      [constants.BROTLI_PARAM_QUALITY]: 11,
      [constants.BROTLI_PARAM_SIZE_HINT]: data.length
    }
  })
  writeFileSync(`${filePath}.br`, br)
  writeFileSync(`${filePath}.gz`, gzipSync(data, { level: 9 }))
  rawTotal += data.length
  brTotal += br.length
}
console.log(`precompress: ${(rawTotal / 1024).toFixed(0)} kB -> brotli ${(brTotal / 1024).toFixed(0)} kB`)
