# Asset label generation

`bin/asset-labels.js` generates the 25 mm x 40 mm, 203 DPI asset labels used on
the shop floor. The output contains a QR code with a compact, lossless field
payload and a human-readable copy of the equipment details.

```sh
node bin/asset-labels.js \
  --sample 3000 \
  --output artifacts/asset-label-benchmark \
  --batch-size 250 \
  --concurrency 4 \
  --json
```

## Label design

- The QR payload uses the `A1|id|name|model|department|location|custodian|status`
  schema. Every field is included; the generator never slices or pads the data.
- UTF-8 byte length is checked against the H-correction, version-10 capacity.
  Oversized records fail with an explicit error instead of being truncated.
- H-level correction is retained for oily and dirty environments.
- The layout requires at least three printer dots per QR module. On 25 mm paper
  at 203 DPI this keeps the QR at version 9 (53 modules) with integer 3-dot
  modules and a four-module quiet zone.
- PNGs are emitted as 1-bit grayscale images. This keeps the 3000-label batch
  below the 6000 KB budget without lowering print quality.
- Equipment name, asset ID, model, department, location, custodian and status
  are rendered on the label with an embedded 1-bit CJK font.

## Resource target

The batch runner uses isolated child processes with a bounded heap. A local
3000-label run completed in about 1.1 s, produced about 5.1 MB of PNG data, and
peaked below 110 MB RSS while maintaining three dots per QR module.
