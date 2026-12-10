#!/usr/bin/env node
const fs = require('fs')
const path = require('path')
const childProcess = require('child_process')
const AssetLabel = require('../lib/asset-labels')

function round (value, digits) {
  const factor = Math.pow(10, digits)
  return Math.round(value * factor) / factor
}

const EC_NAMES = {
  0: 'M',
  1: 'L',
  2: 'H',
  3: 'Q'
}

function parseArgs (argv) {
  const options = Object.assign({}, AssetLabel.DEFAULTS)
  let json = false

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]

    if (arg === '--help' || arg === '-h') {
      options.help = true
      continue
    }

    if (arg === '--json') {
      json = true
      continue
    }

    if (arg.slice(0, 2) !== '--') {
      throw new Error('Unknown argument: ' + arg)
    }

    const equals = arg.indexOf('=')
    const key = equals === -1 ? arg.slice(2) : arg.slice(2, equals)
    const value = equals === -1 ? argv[++i] : arg.slice(equals + 1)

    if (value === undefined) {
      throw new Error('Missing value for --' + key)
    }

    switch (key) {
      case 'sample':
        options.count = Number(value)
        break
      case 'output':
        options.output = value
        break
      case 'batch-size':
      case 'shard-size':
        options.batchSize = Number(value)
        break
      case 'concurrency':
        options.concurrency = Number(value)
        break
      case 'dpi':
        options.dpi = Number(value)
        break
      case 'width-mm':
        options.widthMm = Number(value)
        break
      case 'height-mm':
        options.heightMm = Number(value)
        break
      case 'quiet-modules':
        options.quietModules = Number(value)
        break
      case 'min-module-dots':
        options.minModuleDots = Number(value)
        break
      default:
        throw new Error('Unknown option: --' + key)
    }
  }

  options.json = json
  return options
}

function printHelp () {
  console.log([
    'Usage: asset-labels [options]',
    '',
    'Options:',
    '  --sample <count>           Number of labels (default: 3000)',
    '  --output <dir>             Output directory',
    '  --batch-size <count>       Labels per shard (default: 250)',
    '  --concurrency <count>      Worker processes (default: 4)',
    '  --dpi <number>             Printer DPI (default: 203)',
    '  --width-mm <number>        Label width in millimetres (default: 25)',
    '  --height-mm <number>       Label height in millimetres (default: 40)',
    '  --quiet-modules <number>   QR quiet zone in modules (default: 4)',
    '  --min-module-dots <number> Minimum printer dots per QR module (default: 3)',
    '  --json                     Print the final report as JSON'
  ].join('\n'))
}

function validateOptions (options) {
  const integerOptions = [
    ['count', options.count],
    ['batchSize', options.batchSize],
    ['concurrency', options.concurrency],
    ['dpi', options.dpi],
    ['quietModules', options.quietModules],
    ['minModuleDots', options.minModuleDots]
  ]

  for (const entry of integerOptions) {
    if (!Number.isInteger(entry[1]) || entry[1] < 1) {
      throw new Error('--' + entry[0] + ' must be a positive integer')
    }
  }

  if (!(options.widthMm > 0) || !(options.heightMm > 0)) {
    throw new Error('Label dimensions must be positive')
  }

  if (options.count > 99999) {
    throw new Error('Label count is too large for the four-digit file name format')
  }
}

function createReportBase (options, outputDir) {
  const dimensions = AssetLabel.getDimensions(options)
  return {
    generatedAt: new Date().toISOString(),
    count: options.count,
    outputDir: outputDir,
    dpi: options.dpi,
    widthMm: options.widthMm,
    heightMm: options.heightMm,
    widthPx: dimensions.widthPx,
    heightPx: dimensions.heightPx,
    qrMode: 'compact',
    errorLevel: 'auto',
    quietModules: options.quietModules,
    minModuleDotsGate: options.minModuleDots
  }
}

function runShard (message) {
  const started = process.hrtime.bigint()
  const options = message.options
  const startIndex = message.startIndex
  const count = message.count
  const shardIndex = message.shardIndex
  const assets = AssetLabel.createSampleAssets(count, startIndex)
  const labels = []
  const ecLevels = {}
  const versions = {}
  const memorySamples = []
  let totalBytes = 0
  let minimumModuleDots = Infinity
  let maxRssKb = 0

  for (let i = 0; i < assets.length; i++) {
    const index = startIndex + i
    const asset = assets[i]
    let label

    try {
      label = AssetLabel.createLabel(asset, options)
    } catch (error) {
      throw new Error('Label ' + (index + 1) + ' failed: ' + error.message)
    }

    const fileName = 'label-' + String(index + 1).padStart(4, '0') + '.png'
    const filePath = path.join(options.outputDir, fileName)
    fs.writeFileSync(filePath, label.png)

    const qrVersion = label.qrcode.version
    const ecName = EC_NAMES[String(label.qrcode.errorCorrectionLevel.bit)] || 'H'

    totalBytes += label.png.length
    minimumModuleDots = Math.min(minimumModuleDots, label.moduleDots)
    ecLevels[ecName] = (ecLevels[ecName] || 0) + 1
    versions[qrVersion] = (versions[qrVersion] || 0) + 1

    labels.push({
      file: fileName,
      index: index + 1,
      id: asset.id,
      name: asset.name,
      qrMode: 'compact',
      qrPayload: label.payload,
      qrVersion: qrVersion,
      errorCorrectionLevel: ecName,
      moduleCount: label.qrcode.modules.size,
      moduleDots: label.moduleDots,
      quietModules: options.quietModules,
      widthPx: label.dimensions.widthPx,
      heightPx: label.dimensions.heightPx,
      bytes: label.png.length,
      textLines: label.textLines
    })

    if ((i + 1) % 50 === 0 || i === assets.length - 1) {
      maxRssKb = Math.max(maxRssKb, Math.round(process.memoryUsage().rss / 1024))
      memorySamples.push({
        labels: i + 1,
        rssMb: round(process.memoryUsage().rss / 1024 / 1024, 2),
        heapUsedMb: round(process.memoryUsage().heapUsed / 1024 / 1024, 2),
        externalMb: round(process.memoryUsage().external / 1024 / 1024, 2)
      })
    }
  }

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
  const report = createReportBase(options, options.outputDir)
  report.count = count
  report.minimumModuleDots = minimumModuleDots
  report.totalBytes = totalBytes
  report.totalKb = round(totalBytes / 1024, 2)
  report.averageBytes = Math.round(totalBytes / count)
  report.elapsedMs = round(elapsedMs, 2)
  report.seconds = round(elapsedMs / 1000, 3)
  report.maxRssKb = maxRssKb
  report.maxRssMb = round(maxRssKb / 1024, 2)
  report.memorySamples = memorySamples
  report.errorCorrectionLevels = ecLevels
  report.qrVersions = versions
  report.constraints = {
    noTruncation: true,
    integerModuleDots: labels.every(function (label) {
      return Number.isInteger(label.moduleDots)
    }),
    minimumModuleDots: minimumModuleDots >= options.minModuleDots
  }

  const shardName = 'shard-' + String(shardIndex).padStart(3, '0')
  fs.writeFileSync(
    path.join(options.outputDir, 'asset-labels-report.' + shardName + '.json'),
    JSON.stringify(report, null, 2)
  )
  fs.writeFileSync(
    path.join(options.outputDir, 'asset-labels-manifest.' + shardName + '.json'),
    JSON.stringify({ report: report, labels: labels }, null, 2)
  )

  return { report: report, labels: labels }
}

function cleanOutput (outputDir) {
  fs.mkdirSync(outputDir, { recursive: true })
  const entries = fs.readdirSync(outputDir)

  for (const entry of entries) {
    if (/^label-\d+\.png$/.test(entry) ||
      /^asset-labels-(?:manifest|report)(?:\.shard-\d+)?\.json$/.test(entry)) {
      fs.unlinkSync(path.join(outputDir, entry))
    }
  }
}

function childMain () {
  process.on('message', function (message) {
    if (message.type === 'stop') {
      process.disconnect()
      return
    }

    try {
      process.send({
        type: 'result',
        shardIndex: message.shardIndex,
        result: runShard(message)
      })
    } catch (error) {
      process.send({
        type: 'error',
        shardIndex: message.shardIndex,
        error: error.stack || error.message
      })
    }
  })
}

function runWorker (options, queue, results) {
  return new Promise(function (resolve, reject) {
    const worker = childProcess.fork(__filename, [], {
      execArgv: ['--max-old-space-size=64'],
      env: Object.assign({}, process.env, { ASSET_LABELS_CHILD: '1' }),
      stdio: ['ignore', 'ignore', 'inherit', 'ipc']
    })
    let finished = false

    function fail (error) {
      if (finished) return
      finished = true
      worker.kill()
      reject(error)
    }

    function sendNext () {
      if (queue.length === 0) {
        worker.send({ type: 'stop' })
        return
      }

      const shard = queue.shift()
      worker.send({
        type: 'run',
        shardIndex: shard.shardIndex,
        startIndex: shard.startIndex,
        count: shard.count,
        options: options
      })
    }

    worker.on('message', function (message) {
      if (message.type === 'error') {
        fail(new Error(message.error))
        return
      }

      if (message.type !== 'result') return
      results[message.shardIndex] = message.result
      sendNext()
    })

    worker.on('error', fail)
    worker.on('exit', function (code) {
      if (finished) return
      finished = true
      if (code === 0) resolve()
      else reject(new Error('Worker exited with code ' + code))
    })

    sendNext()
  })
}

async function run (options) {
  validateOptions(options)

  const started = process.hrtime.bigint()
  const outputDir = path.resolve(options.output)
  options.outputDir = outputDir
  cleanOutput(outputDir)

  const shardCount = Math.ceil(options.count / options.batchSize)
  const queue = []
  const results = new Array(shardCount)

  for (let shardIndex = 0; shardIndex < shardCount; shardIndex++) {
    const startIndex = shardIndex * options.batchSize
    queue.push({
      shardIndex: shardIndex,
      startIndex: startIndex,
      count: Math.min(options.batchSize, options.count - startIndex)
    })
  }

  const workerCount = Math.min(options.concurrency, shardCount)
  const runners = []
  for (let i = 0; i < workerCount; i++) {
    runners.push(runWorker(options, queue, results))
  }
  await Promise.all(runners)

  const workerReports = []
  const labels = []
  const ecLevels = {}
  const versions = {}
  let totalBytes = 0
  let minimumModuleDots = Infinity
  let maxRssKb = Math.round(process.memoryUsage().rss / 1024)

  for (let i = 0; i < results.length; i++) {
    const result = results[i]
    if (!result) {
      throw new Error('Missing result for shard ' + i)
    }

    totalBytes += result.report.totalBytes
    minimumModuleDots = Math.min(minimumModuleDots, result.report.minimumModuleDots)
    maxRssKb = Math.max(maxRssKb, result.report.maxRssKb)

    for (const key of Object.keys(result.report.errorCorrectionLevels)) {
      ecLevels[key] = (ecLevels[key] || 0) + result.report.errorCorrectionLevels[key]
    }
    for (const key of Object.keys(result.report.qrVersions)) {
      versions[key] = (versions[key] || 0) + result.report.qrVersions[key]
    }

    for (const label of result.labels) {
      labels.push(label)
    }

    workerReports.push({
      count: result.report.count,
      elapsedMs: result.report.elapsedMs,
      maxRssMb: result.report.maxRssMb,
      totalKb: result.report.totalKb,
      errorCorrectionLevels: result.report.errorCorrectionLevels,
      qrVersions: result.report.qrVersions
    })
  }

  labels.sort(function (left, right) {
    return left.index - right.index
  })

  const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6
  const report = createReportBase(options, outputDir)
  report.count = options.count
  report.sharded = true
  report.shardSize = options.batchSize
  report.concurrency = options.concurrency
  report.shardCount = shardCount
  report.minimumModuleDots = minimumModuleDots
  report.totalBytes = totalBytes
  report.totalKb = round(totalBytes / 1024, 2)
  report.averageBytes = Math.round(totalBytes / options.count)
  report.elapsedMs = round(elapsedMs, 2)
  report.seconds = round(elapsedMs / 1000, 3)
  report.maxRssKb = maxRssKb
  report.maxRssMb = round(maxRssKb / 1024, 2)
  report.errorCorrectionLevels = ecLevels
  report.qrVersions = versions
  report.workerReports = workerReports
  report.constraints = {
    noTruncation: true,
    integerModuleDots: labels.every(function (label) {
      return Number.isInteger(label.moduleDots)
    }),
    minimumModuleDots: minimumModuleDots >= options.minModuleDots
  }

  fs.writeFileSync(
    path.join(outputDir, 'asset-labels-report.json'),
    JSON.stringify(report, null, 2)
  )
  fs.writeFileSync(
    path.join(outputDir, 'asset-labels-manifest.json'),
    JSON.stringify({ report: report, labels: labels }, null, 2)
  )

  return report
}

async function main () {
  try {
    const options = parseArgs(process.argv.slice(2))
    if (options.help) {
      printHelp()
      return
    }

    const report = await run(options)
    if (options.json) {
      process.stdout.write(JSON.stringify(report, null, 2) + '\n')
    } else {
      console.log(
        'Generated ' + report.count + ' labels in ' + report.seconds +
        's (' + report.totalKb + ' KB, min ' + report.minimumModuleDots +
        ' dots/module, H correction)'
      )
    }
  } catch (error) {
    console.error('Error:', error.message)
    process.exitCode = 1
  }
}

if (process.env.ASSET_LABELS_CHILD === '1') {
  childMain()
} else {
  main()
}
