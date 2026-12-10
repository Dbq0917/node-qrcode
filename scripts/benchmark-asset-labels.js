#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const childProcess = require('child_process')

const root = path.resolve(__dirname, '..')
const output = path.join(root, 'artifacts', 'asset-label-benchmark')
const count = 3000
const command = [
  'node bin/asset-labels.js',
  '--sample ' + count,
  '--output ' + output,
  '--batch-size 250',
  '--concurrency 4',
  '--json'
].join(' ')

const start = process.hrtime.bigint()
const child = childProcess.spawnSync(
  process.execPath,
  [
    'bin/asset-labels.js',
    '--sample', String(count),
    '--output', output,
    '--batch-size', '250',
    '--concurrency', '4',
    '--json'
  ],
  {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024
  }
)
const wallMs = Number(process.hrtime.bigint() - start) / 1e6

if (child.status !== 0) {
  process.stderr.write(child.stderr || child.stdout)
  process.exit(child.status || 1)
}

const report = JSON.parse(child.stdout)
const files = fs.readdirSync(output).filter(function (file) {
  return /^label-\d+\.png$/.test(file)
})
const totalBytes = files.reduce(function (total, file) {
  return total + fs.statSync(path.join(output, file)).size
}, 0)
const manifest = JSON.parse(
  fs.readFileSync(path.join(output, 'asset-labels-manifest.json'), 'utf8')
)
const integerModules = manifest.labels.every(function (label) {
  return Number.isInteger(label.moduleDots)
})
const allPngsValid = files.every(function (file) {
  const header = fs.readFileSync(path.join(output, file)).slice(0, 24)
  return header.slice(0, 8).equals(
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) &&
    header.readUInt32BE(16) === report.widthPx &&
    header.readUInt32BE(20) === report.heightPx
})
const checks = {
  countMatches: files.length === count,
  generationWithinMs: report.elapsedMs <= 5000,
  wallWithinMs: wallMs <= 5000,
  totalSizeWithinLimit: totalBytes <= 6000 * 1024,
  rssWithinLimit: report.maxRssMb <= 120,
  integerModules: integerModules,
  allPngsValid: allPngsValid
}
const passed = Object.keys(checks).every(function (key) {
  return checks[key]
})

const result = {
  at: new Date().toISOString(),
  count: count,
  command: command,
  wallMs: Math.round(wallMs * 100) / 100,
  generationMs: report.elapsedMs,
  seconds: report.seconds,
  pngFileCount: files.length,
  pngTotalBytes: totalBytes,
  pngTotalKb: Math.round(totalBytes / 1024 * 100) / 100,
  reportTotalKb: report.totalKb,
  dimensions: {
    width: report.widthPx,
    height: report.heightPx,
    bitDepth: 1,
    colorType: 0
  },
  maxRssMb: report.maxRssMb,
  maxRssKb: report.maxRssKb,
  minimumModuleDots: report.minimumModuleDots,
  errorCorrectionLevels: report.errorCorrectionLevels,
  qrVersions: report.qrVersions,
  thresholds: {
    maxElapsedMs: 5000,
    maxTotalBytes: 6000 * 1024,
    maxRssMb: 120
  },
  checks: checks,
  passed: passed,
  report: report
}

fs.writeFileSync(
  path.join(root, 'artifacts', 'asset-label-benchmark.json'),
  JSON.stringify(result, null, 2)
)

console.log(JSON.stringify({
  passed: passed,
  checks: checks,
  seconds: result.seconds,
  wallMs: result.wallMs,
  totalKb: result.pngTotalKb,
  maxRssMb: result.maxRssMb,
  minimumModuleDots: result.minimumModuleDots
}, null, 2))

if (!passed) {
  process.exitCode = 1
}
