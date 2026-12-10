const zlib = require('zlib')

const CRC_TABLE = (function buildCrcTable () {
  const table = new Uint32Array(256)

  for (let n = 0; n < 256; n++) {
    let value = n
    for (let k = 0; k < 8; k++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[n] = value >>> 0
  }

  return table
}())

function crc32 (buffer) {
  let crc = 0xffffffff

  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }

  return (crc ^ 0xffffffff) >>> 0
}

function chunk (type, data) {
  const typeBuffer = Buffer.from(type, 'ascii')
  const output = Buffer.alloc(12 + data.length)

  output.writeUInt32BE(data.length, 0)
  typeBuffer.copy(output, 4)
  data.copy(output, 8)
  output.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 8 + data.length)

  return output
}

class MonochromeImage {
  constructor (width, height) {
    this.width = width
    this.height = height
    this.stride = (width + 7) >> 3
    this.data = Buffer.alloc(this.stride * height, 0xff)
  }

  setBlack (x, y) {
    if (x < 0 || y < 0 || x >= this.width || y >= this.height) {
      return
    }

    const offset = y * this.stride + (x >> 3)
    this.data[offset] &= ~(0x80 >> (x & 7))
  }

  drawQr (qrcode, x, y, scale) {
    const size = qrcode.modules.size
    const modules = qrcode.modules.data

    for (let row = 0; row < size; row++) {
      for (let col = 0; col < size; col++) {
        if (!modules[row * size + col]) continue

        const startX = x + col * scale
        const startY = y + row * scale
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) {
            this.setBlack(startX + dx, startY + dy)
          }
        }
      }
    }
  }

  toPng () {
    const raw = Buffer.alloc((this.stride + 1) * this.height)

    for (let row = 0; row < this.height; row++) {
      const target = row * (this.stride + 1)
      raw[target] = 0
      this.data.copy(raw, target + 1, row * this.stride, (row + 1) * this.stride)
    }

    const header = Buffer.alloc(13)
    header.writeUInt32BE(this.width, 0)
    header.writeUInt32BE(this.height, 4)
    header[8] = 1
    header[9] = 0
    header[10] = 0
    header[11] = 0
    header[12] = 0

    const compressed = zlib.deflateSync(raw, {
      level: 9,
      memLevel: 9,
      strategy: zlib.constants.Z_DEFAULT_STRATEGY
    })

    return Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', header),
      chunk('IDAT', compressed),
      chunk('IEND', Buffer.alloc(0))
    ])
  }
}

exports.MonochromeImage = MonochromeImage
