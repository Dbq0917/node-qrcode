#!/usr/bin/env python3

import os
import struct

from PIL import Image, ImageDraw, ImageFont


REGULAR_FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc"
BOLD_FONT = "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc"
OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "..", "lib", "asset-labels", "fonts")


def gbk_characters():
    chars = {chr(code) for code in range(0x20, 0x7F)}
    for lead in range(0x81, 0xFF):
        for trail in range(0x40, 0xFF):
            try:
                char = bytes((lead, trail)).decode("gbk")
            except UnicodeDecodeError:
                continue
            if len(char) == 1:
                chars.add(char)
    chars.update("·，。、；：（）《》〈〉【】“”‘’—…")
    return sorted(chars, key=ord)


def render_font(font_path, size, chars, output_path):
    font = ImageFont.truetype(font_path, size=size, index=2)
    cell_width = size + 2
    cell_height = size + 4
    origin_y = -round(size * 0.22)
    row_bytes = (cell_width + 7) // 8

    entries = []
    for char in chars:
        cell = Image.new("1", (cell_width, cell_height), 0)
        if char != " ":
            metric = font.getbbox(char)
            draw = ImageDraw.Draw(cell)
            draw.text((-metric[0], origin_y), char, font=font, fill=1)

        advance = max(1, round(font.getlength(char)))
        rows = []
        for y in range(cell_height):
            value = 0
            for x in range(cell_width):
                value = (value << 1) | (1 if cell.getpixel((x, y)) else 0)
            value <<= row_bytes * 8 - cell_width
            rows.append(value.to_bytes(row_bytes, byteorder="big"))
        entries.append((ord(char), advance, b"".join(rows)))

    with open(output_path, "wb") as output:
        output.write(b"ALF1")
        output.write(struct.pack("<BBI", cell_width, cell_height, len(entries)))
        for codepoint, advance, bitmap in entries:
            output.write(struct.pack("<IB", codepoint, advance))
            output.write(bitmap)

    print(
        "%s: %d glyphs, %dx%d, %d bytes"
        % (output_path, len(entries), cell_width, cell_height, os.path.getsize(output_path))
    )


def main():
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    chars = gbk_characters()
    render_font(BOLD_FONT, 18, chars, os.path.join(OUTPUT_DIR, "name-18.bin"))
    render_font(REGULAR_FONT, 14, chars, os.path.join(OUTPUT_DIR, "detail-14.bin"))


if __name__ == "__main__":
    main()
