const QRCode = require('../core/qrcode')
const ECLevel = require('../core/error-correction-level')
const Version = require('../core/version')
const Font = require('./font')
const MonochromeImage = require('./png').MonochromeImage

const SCHEMA_VERSION = 'A1'
const MAX_PAYLOAD_BYTES = Version.getCapacity(10, ECLevel.H)
const FIELD_NAMES = [
  'id',
  'name',
  'model',
  'department',
  'location',
  'custodian',
  'status'
]

const EQUIPMENT = [
  ['数控车床 CK6140', 'CK6140', '一车间', 'A区-03排-12位', '张伟'],
  ['立式加工中心 VMC850', 'VMC850', '二车间', 'B区-01排-08位', '李娜'],
  ['桥式起重机 QD10T', 'QD10T', '装配车间', 'C区-07排-21位', '王强'],
  ['空气压缩机 GA75', 'GA75', '动力车间', 'D区-02排-05位', '刘洋'],
  ['注塑成型机 IM250', 'IM250', '三车间', 'A区-08排-03位', '陈静'],
  ['数控铣床 XK7136', 'XK7136', '一车间', 'B区-04排-16位', '赵磊'],
  ['焊接机器人 KR16', 'KR16', '焊接班组', 'E区-05排-09位', '孙丽'],
  ['锅炉给水泵 DG65', 'DG65', '动力车间', 'F区-02排-11位', '周杰'],
  ['叉车充电器 CD100', 'CD100', '仓储中心', 'G区-01排-02位', '吴敏'],
  ['配电柜变频器 ACS580', 'ACS580', '维修班', 'H区-06排-14位', '郑昊']
]

const DEFAULTS = {
  count: 3000,
  batchSize: 250,
  concurrency: 4,
  output: 'asset-labels',
  dpi: 203,
  widthMm: 25,
  heightMm: 40,
  quietModules: 4,
  minModuleDots: 3
}

function validateField (value, field) {
  if (value === undefined || value === null || String(value).length === 0) {
    throw new Error('Missing asset field: ' + field)
  }

  const text = String(value)
  if (text.indexOf('|') !== -1 || /[\r\n]/.test(text)) {
    throw new Error('Asset field "' + field + '" contains an unsupported separator')
  }

  return text
}

function buildCompactPayload (asset) {
  return [SCHEMA_VERSION].concat(FIELD_NAMES.map(function (field) {
    return validateField(asset[field], field)
  })).join('|')
}

function parseCompactPayload (payload) {
  const parts = payload.split('|')
  if (parts.length !== FIELD_NAMES.length + 1 || parts[0] !== SCHEMA_VERSION) {
    throw new Error('Invalid compact asset payload')
  }

  const asset = {}
  for (let i = 0; i < FIELD_NAMES.length; i++) {
    asset[FIELD_NAMES[i]] = parts[i + 1]
  }
  return asset
}

function assertNoTruncation (asset, payload) {
  const decoded = parseCompactPayload(payload)

  for (const field of FIELD_NAMES) {
    if (decoded[field] !== String(asset[field])) {
      throw new Error('Asset payload was truncated or changed in field: ' + field)
    }
  }
}

function assertPayloadFits (payload) {
  const bytes = Buffer.byteLength(payload, 'utf8')

  if (bytes > MAX_PAYLOAD_BYTES) {
    throw new Error(
      'Compact payload is ' + bytes + ' UTF-8 bytes; the H-correction, ' +
      'version-10 limit at 3 dots/module is ' + MAX_PAYLOAD_BYTES +
      ' bytes. Refusing to truncate the label.'
    )
  }

  return bytes
}

function createSampleAsset (index) {
  const equipment = EQUIPMENT[index % EQUIPMENT.length]
  const serial = String(100000 + index).padStart(6, '0')

  return {
    id: 'ZC-2026-' + String(index % 97).padStart(2, '0') + '-' + serial,
    name: equipment[0],
    model: equipment[1],
    department: equipment[2],
    location: equipment[3],
    custodian: equipment[4],
    status: '在用'
  }
}

function createSampleAssets (count, startIndex) {
  const first = startIndex || 0
  const assets = new Array(count)

  for (let i = 0; i < count; i++) {
    assets[i] = createSampleAsset(first + i)
  }

  return assets
}

function getDimensions (options) {
  return {
    widthPx: Math.round(options.widthMm / 25.4 * options.dpi),
    heightPx: Math.round(options.heightMm / 25.4 * options.dpi)
  }
}

function getModuleDots (moduleCount, options, dimensions) {
  const quiet = options.quietModules * 2
  const dots = Math.floor(Math.min(dimensions.widthPx, dimensions.heightPx) /
    (moduleCount + quiet))

  if (dots < options.minModuleDots) {
    throw new Error(
      'QR version ' + ((moduleCount - 17) / 4) +
      ' needs ' + dots + ' dots/module on this label; minimum is ' +
      options.minModuleDots + '. Shorten the payload instead of truncating it.'
    )
  }

  return dots
}

function createLayout (asset, qrcode, options, dimensions, moduleDots) {
  const nameFont = Font.name()
  const detailFont = Font.detail()
  const maxTextWidth = dimensions.widthPx - 10
  const lines = []

  for (const line of Font.wrap(nameFont, asset.name, maxTextWidth)) {
    lines.push({ text: line, font: nameFont, height: nameFont.cellHeight + 3 })
  }

  lines.push({ text: asset.id, font: detailFont, height: detailFont.cellHeight + 2 })

  const details = [
    '型号 ' + asset.model + ' · ' + asset.department,
    asset.location + ' · ' + asset.custodian + ' · ' + asset.status
  ]

  for (const detail of details) {
    for (const line of Font.wrap(detailFont, detail, maxTextWidth)) {
      lines.push({ text: line, font: detailFont, height: detailFont.cellHeight + 2 })
    }
  }

  const quietPixels = options.quietModules * moduleDots
  const symbolPixels = qrcode.modules.size * moduleDots
  const qrX = Math.floor((dimensions.widthPx - symbolPixels) / 2)
  const qrY = quietPixels
  const textTop = qrY + symbolPixels + 14
  const textHeight = lines.reduce(function (total, line) {
    return total + line.height
  }, 0)

  if (textTop + textHeight > dimensions.heightPx - 5) {
    throw new Error('Human-readable label text does not fit; refusing to truncate it')
  }

  return {
    lines: lines,
    qrX: qrX,
    qrY: qrY,
    textTop: textTop
  }
}

function renderLabel (asset, qrcode, options, dimensions, moduleDots) {
  const layout = createLayout(asset, qrcode, options, dimensions, moduleDots)
  const image = new MonochromeImage(dimensions.widthPx, dimensions.heightPx)

  image.drawQr(qrcode, layout.qrX, layout.qrY, moduleDots)

  let y = layout.textTop
  for (const line of layout.lines) {
    const width = Font.measure(line.font, line.text)
    const x = Math.max(0, Math.floor((dimensions.widthPx - width) / 2))
    Font.draw(image, line.font, line.text, x, y)
    y += line.height
  }

  return {
    png: image.toPng(),
    textLines: layout.lines.length
  }
}

function createLabel (asset, options) {
  const opts = Object.assign({}, DEFAULTS, options)
  const payload = buildCompactPayload(asset)
  assertNoTruncation(asset, payload)
  assertPayloadFits(payload)

  const qrcode = QRCode.create(payload, {
    errorCorrectionLevel: ECLevel.H
  })
  const dimensions = getDimensions(opts)
  const moduleDots = getModuleDots(qrcode.modules.size, opts, dimensions)
  const rendered = renderLabel(asset, qrcode, opts, dimensions, moduleDots)

  return {
    payload: payload,
    qrcode: qrcode,
    png: rendered.png,
    textLines: rendered.textLines,
    moduleDots: moduleDots,
    dimensions: dimensions
  }
}

exports.DEFAULTS = DEFAULTS
exports.FIELD_NAMES = FIELD_NAMES
exports.buildCompactPayload = buildCompactPayload
exports.parseCompactPayload = parseCompactPayload
exports.assertPayloadFits = assertPayloadFits
exports.MAX_PAYLOAD_BYTES = MAX_PAYLOAD_BYTES
exports.createSampleAsset = createSampleAsset
exports.createSampleAssets = createSampleAssets
exports.createLabel = createLabel
exports.getDimensions = getDimensions
