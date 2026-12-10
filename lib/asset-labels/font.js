const fs = require('fs')
const path = require('path')

const FONT_DIR = path.join(__dirname, 'fonts')
const cache = new Map()

function loadFont (fileName) {
  if (cache.has(fileName)) {
    return cache.get(fileName)
  }

  const data = fs.readFileSync(path.join(FONT_DIR, fileName))
  if (data.toString('ascii', 0, 4) !== 'ALF1') {
    throw new Error('Invalid asset-label font: ' + fileName)
  }

  const cellWidth = data.readUInt8(4)
  const cellHeight = data.readUInt8(5)
  const count = data.readUInt32LE(6)
  const rowBytes = (cellWidth + 7) >> 3
  const glyphBytes = rowBytes * cellHeight
  const glyphs = new Map()
  let offset = 10

  for (let i = 0; i < count; i++) {
    const codepoint = data.readUInt32LE(offset)
    const advance = data.readUInt8(offset + 4)
    glyphs.set(codepoint, {
      advance: advance,
      offset: offset + 5
    })
    offset += 5 + glyphBytes
  }

  const font = {
    data: data,
    cellWidth: cellWidth,
    cellHeight: cellHeight,
    rowBytes: rowBytes,
    glyphBytes: glyphBytes,
    glyphs: glyphs,
    fallback: glyphs.get(0x3f)
  }

  cache.set(fileName, font)
  return font
}

function getGlyph (font, char) {
  return font.glyphs.get(char.codePointAt(0)) || font.fallback
}

function getAdvance (font, char) {
  const glyph = getGlyph(font, char)
  return glyph ? glyph.advance : 0
}

function measure (font, text) {
  let width = 0
  for (const char of text) {
    width += getAdvance(font, char)
  }
  return width
}

function draw (image, font, text, x, y) {
  let cursor = x

  for (const char of text) {
    const glyph = getGlyph(font, char)
    if (!glyph) continue

    for (let row = 0; row < font.cellHeight; row++) {
      const rowOffset = glyph.offset + row * font.rowBytes
      for (let col = 0; col < font.cellWidth; col++) {
        if (font.data[rowOffset + (col >> 3)] & (0x80 >> (col & 7))) {
          image.setBlack(cursor + col, y + row)
        }
      }
    }

    cursor += glyph.advance
  }

  return cursor - x
}

function findBreak (text, index) {
  for (let i = index - 1; i > 0; i--) {
    if (text[i] === ' ' || text[i] === '·' || text[i] === '|') {
      return i
    }
  }
  return -1
}

function wrap (font, text, maxWidth) {
  const lines = []
  let current = ''
  let width = 0

  for (const char of text) {
    const charWidth = getAdvance(font, char)

    if (current && width + charWidth > maxWidth) {
      const breakAt = findBreak(current, current.length)

      if (breakAt > 0) {
        lines.push(current.slice(0, breakAt).trimEnd())
        current = current.slice(breakAt + 1).trimStart()
        width = measure(font, current)
      } else {
        lines.push(current)
        current = ''
        width = 0
      }
    }

    current += char
    width += charWidth
  }

  if (current.length > 0) {
    lines.push(current.trimEnd())
  }

  return lines
}

exports.name = function nameFont () {
  return loadFont('name-18.bin')
}

exports.detail = function detailFont () {
  return loadFont('detail-14.bin')
}

exports.measure = measure
exports.draw = draw
exports.wrap = wrap
