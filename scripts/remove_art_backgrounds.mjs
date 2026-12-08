import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(path.resolve(process.cwd(), 'apps/mobile/package.json'))
const { PNG } = require('pngjs')

const ART_DIR = path.resolve(process.cwd(), 'apps/mobile/assets/art')
const PARTS_DIR = path.resolve(ART_DIR, 'parts')
const TARGET_FILES = [
  'diamond-vault.png',
  'paper-hands.png',
  'rug-dodger.png',
  'longtail-hunter.png',
  'daily-mystery.png',
  'watch-compass.png',
]
const PART_FILES = [
  'pedestal-base.png',
  'shield-core.png',
  'vault-core.png',
  'crane-core.png',
  'prism-core.png',
  'orbit-shard-emerald.png',
  'orbit-shard-gold.png',
  'capsule-cup.png',
  'capsule-lid.png',
  'capsule-crystal.png',
  'compass-casing.png',
  'compass-needle.png',
]

function rgbDist(r1, g1, b1, r2, g2, b2) {
  const dr = r1 - r2
  const dg = g1 - g2
  const db = b1 - b2
  return Math.sqrt(dr * dr + dg * dg + db * db)
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)))
  return t * t * (3 - 2 * t)
}

function averageStripPixel(data, width, height, x0, y0, x1, y1) {
  let sr = 0
  let sg = 0
  let sb = 0
  let n = 0
  for (let y = Math.max(0, y0); y <= Math.min(height - 1, y1); y += 1) {
    for (let x = Math.max(0, x0); x <= Math.min(width - 1, x1); x += 1) {
      const idx = (y * width + x) * 4
      sr += data[idx]
      sg += data[idx + 1]
      sb += data[idx + 2]
      n += 1
    }
  }
  return [sr / n, sg / n, sb / n]
}

function centerNonTransparentBoundingBox(png) {
  const { width, height, data } = png
  let minX = width
  let minY = height
  let maxX = -1
  let maxY = -1

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const alpha = data[(y * width + x) * 4 + 3]
      if (alpha > 0) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (y < minY) minY = y
        if (y > maxY) maxY = y
      }
    }
  }

  if (maxX < minX || maxY < minY) {
    throw new Error('Cannot center compass-needle.png: no non-transparent pixels found')
  }

  const bboxCenterX = (minX + maxX + 1) / 2
  const bboxCenterY = (minY + maxY + 1) / 2
  const shiftX = Math.round(width / 2 - bboxCenterX)
  const shiftY = Math.round(height / 2 - bboxCenterY)

  if (shiftX === 0 && shiftY === 0) {
    return { shifted: false, shiftX: 0, shiftY: 0, bbox: [minX, minY, maxX, maxY] }
  }

  const next = new Uint8Array(data.length)
  for (let y = 0; y < height; y += 1) {
    const ny = y + shiftY
    if (ny < 0 || ny >= height) continue
    for (let x = 0; x < width; x += 1) {
      const nx = x + shiftX
      if (nx < 0 || nx >= width) continue
      const srcIdx = (y * width + x) * 4
      const dstIdx = (ny * width + nx) * 4
      next[dstIdx] = data[srcIdx]
      next[dstIdx + 1] = data[srcIdx + 1]
      next[dstIdx + 2] = data[srcIdx + 2]
      next[dstIdx + 3] = data[srcIdx + 3]
    }
  }
  data.set(next)

  return { shifted: true, shiftX, shiftY, bbox: [minX, minY, maxX, maxY] }
}

function assertCornersTransparent(png, fileName) {
  const { width, height, data } = png
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ]
  for (const [cx, cy] of corners) {
    const alpha = data[(cy * width + cx) * 4 + 3]
    if (alpha !== 0) {
      throw new Error(`Corner (${cx}, ${cy}) of ${fileName} has alpha=${alpha} (expected 0)`)
    }
  }
}

function removeBackgroundFromPng(filePath, { centerBbox = false } = {}) {
  const raw = fs.readFileSync(filePath)
  const png = PNG.sync.read(raw)
  const { width, height, data } = png
  const totalPixels = width * height
  const fileName = path.basename(filePath)

  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ]
  const alreadyTransparent = corners.every(([cx, cy]) => data[(cy * width + cx) * 4 + 3] === 0)
  if (alreadyTransparent) {
    let centerInfo = null
    if (centerBbox) {
      centerInfo = centerNonTransparentBoundingBox(png)
      if (centerInfo.shifted) {
        assertCornersTransparent(png, fileName)
        fs.writeFileSync(filePath, PNG.sync.write(png))
      }
    }
    let existingZero = 0
    for (let i = 3; i < data.length; i += 4) {
      if (data[i] === 0) existingZero += 1
    }
    return {
      file: fileName,
      width,
      height,
      transparentPct: Number(((existingZero / totalPixels) * 100).toFixed(2)),
      skipped: true,
      centerInfo,
    }
  }

  // Fit Coons-patch backdrop model from smoothed 8px perimeter strips + 4 corners
  const topStrip = Array.from({ length: width }, (_, x) =>
    averageStripPixel(data, width, height, x - 4, 0, x + 4, 7),
  )
  const botStrip = Array.from({ length: width }, (_, x) =>
    averageStripPixel(data, width, height, x - 4, height - 8, x + 4, height - 1),
  )
  const leftStrip = Array.from({ length: height }, (_, y) =>
    averageStripPixel(data, width, height, 0, y - 4, 7, y + 4),
  )
  const rightStrip = Array.from({ length: height }, (_, y) =>
    averageStripPixel(data, width, height, width - 8, y - 4, width - 1, y + 4),
  )

  const cTL = averageStripPixel(data, width, height, 0, 0, 7, 7)
  const cTR = averageStripPixel(data, width, height, width - 8, 0, width - 1, 7)
  const cBL = averageStripPixel(data, width, height, 0, height - 8, 7, height - 1)
  const cBR = averageStripPixel(data, width, height, width - 8, height - 8, width - 1, height - 1)

  const bgModelR = new Float32Array(totalPixels)
  const bgModelG = new Float32Array(totalPixels)
  const bgModelB = new Float32Array(totalPixels)
  const distToBg = new Float32Array(totalPixels)
  const chroma = new Float32Array(totalPixels)

  for (let y = 0; y < height; y += 1) {
    const ty = height > 1 ? y / (height - 1) : 0
    for (let x = 0; x < width; x += 1) {
      const tx = width > 1 ? x / (width - 1) : 0
      const p = y * width + x
      const idx = p * 4

      const wTL = (1 - tx) * (1 - ty)
      const wTR = tx * (1 - ty)
      const wBL = (1 - tx) * ty
      const wBR = tx * ty

      const bR =
        (1 - ty) * topStrip[x][0] +
        ty * botStrip[x][0] +
        (1 - tx) * leftStrip[y][0] +
        tx * rightStrip[y][0] -
        (wTL * cTL[0] + wTR * cTR[0] + wBL * cBL[0] + wBR * cBR[0])
      const bG =
        (1 - ty) * topStrip[x][1] +
        ty * botStrip[x][1] +
        (1 - tx) * leftStrip[y][1] +
        tx * rightStrip[y][1] -
        (wTL * cTL[1] + wTR * cTR[1] + wBL * cBL[1] + wBR * cBR[1])
      const bB =
        (1 - ty) * topStrip[x][2] +
        ty * botStrip[x][2] +
        (1 - tx) * leftStrip[y][2] +
        tx * rightStrip[y][2] -
        (wTL * cTL[2] + wTR * cTR[2] + wBL * cBL[2] + wBR * cBR[2])

      bgModelR[p] = bR
      bgModelG[p] = bG
      bgModelB[p] = bB

      const r = data[idx]
      const g = data[idx + 1]
      const b = data[idx + 2]
      distToBg[p] = rgbDist(r, g, b, bR, bG, bB)
      chroma[p] = Math.max(r, g, b) - Math.min(r, g, b)
    }
  }

  // Compute 3x3 Sobel RGB gradient magnitude normalized cleanly
  const sobel = new Float32Array(totalPixels)
  for (let y = 1; y < height - 1; y += 1) {
    for (let x = 1; x < width - 1; x += 1) {
      const p = y * width + x
      let maxMag = 0
      for (let c = 0; c < 3; c += 1) {
        const tlP = ((y - 1) * width + (x - 1)) * 4 + c
        const tcP = ((y - 1) * width + x) * 4 + c
        const trP = ((y - 1) * width + (x + 1)) * 4 + c
        const mlP = (y * width + (x - 1)) * 4 + c
        const mrP = (y * width + (x + 1)) * 4 + c
        const blP = ((y + 1) * width + (x - 1)) * 4 + c
        const bcP = ((y + 1) * width + x) * 4 + c
        const brP = ((y + 1) * width + (x + 1)) * 4 + c

        const gx =
          -data[tlP] +
          data[trP] -
          2 * data[mlP] +
          2 * data[mrP] -
          data[blP] +
          data[brP]
        const gy =
          -data[tlP] -
          2 * data[tcP] -
          data[trP] +
          data[blP] +
          2 * data[bcP] +
          data[brP]
        const mag = Math.sqrt(gx * gx + gy * gy) / 4
        if (mag > maxMag) maxMag = mag
      }
      sobel[p] = maxMag
    }
  }

  // Border-seeded 4-connected BFS with Sobel edge barrier
  const isBg = new Uint8Array(totalPixels)
  const queue = new Int32Array(totalPixels)
  let head = 0
  let tail = 0

  const trySeed = (x, y) => {
    const p = y * width + x
    if (isBg[p]) return
    if (distToBg[p] <= 26 && chroma[p] <= 24) {
      isBg[p] = 1
      queue[tail] = p
      tail += 1
    }
  }

  for (let x = 0; x < width; x += 1) {
    trySeed(x, 0)
    trySeed(x, height - 1)
  }
  for (let y = 1; y < height - 1; y += 1) {
    trySeed(0, y)
    trySeed(width - 1, y)
  }

  const dx = [1, -1, 0, 0]
  const dy = [0, 0, 1, -1]

  while (head < tail) {
    const u = queue[head]
    head += 1
    const ux = u % width
    const uy = (u / width) | 0
    const uIdx = u * 4
    const ur = data[uIdx]
    const ug = data[uIdx + 1]
    const ub = data[uIdx + 2]

    for (let dir = 0; dir < 4; dir += 1) {
      const vx = ux + dx[dir]
      const vy = uy + dy[dir]
      if (vx < 0 || vx >= width || vy < 0 || vy >= height) continue
      const v = vy * width + vx
      if (isBg[v]) continue

      const vIdx = v * 4
      const vr = data[vIdx]
      const vg = data[vIdx + 1]
      const vb = data[vIdx + 2]

      if (
        distToBg[v] <= 14 &&
        rgbDist(ur, ug, ub, vr, vg, vb) <= 5 &&
        sobel[v] <= 18 &&
        chroma[v] <= 20
      ) {
        isBg[v] = 1
        queue[tail] = v
        tail += 1
      }
    }
  }

  // 3px morphological inward edge band for smooth anti-aliased alpha feathering
  const edgeDistance = new Uint8Array(totalPixels)
  edgeDistance.fill(255)
  const edgeQueue = new Int32Array(totalPixels)
  let eHead = 0
  let eTail = 0

  for (let p = 0; p < totalPixels; p += 1) {
    if (isBg[p]) {
      edgeDistance[p] = 0
      edgeQueue[eTail] = p
      eTail += 1
    }
  }

  while (eHead < eTail) {
    const u = edgeQueue[eHead]
    eHead += 1
    const d = edgeDistance[u]
    if (d >= 3) continue
    const ux = u % width
    const uy = (u / width) | 0
    for (let dir = 0; dir < 4; dir += 1) {
      const vx = ux + dx[dir]
      const vy = uy + dy[dir]
      if (vx < 0 || vx >= width || vy < 0 || vy >= height) continue
      const v = vy * width + vx
      if (edgeDistance[v] === 255) {
        edgeDistance[v] = d + 1
        edgeQueue[eTail] = v
        eTail += 1
      }
    }
  }

  let transparentCount = 0
  for (let p = 0; p < totalPixels; p += 1) {
    const idx = p * 4
    if (isBg[p]) {
      data[idx + 3] = 0
      transparentCount += 1
      continue
    }

    if (edgeDistance[p] <= 3 && distToBg[p] < 26) {
      const t = smoothstep(6, 26, distToBg[p])
      const distFactor = (edgeDistance[p] - 1) / 3
      const alpha = Math.round(255 * Math.max(distFactor, t))
      data[idx + 3] = alpha
      if (alpha === 0) {
        transparentCount += 1
      } else if (alpha < 255) {
        const aNorm = Math.max(0.25, alpha / 255)
        data[idx] = Math.max(
          0,
          Math.min(255, Math.round((data[idx] - bgModelR[p] * (1 - aNorm)) / aNorm)),
        )
        data[idx + 1] = Math.max(
          0,
          Math.min(255, Math.round((data[idx + 1] - bgModelG[p] * (1 - aNorm)) / aNorm)),
        )
        data[idx + 2] = Math.max(
          0,
          Math.min(255, Math.round((data[idx + 2] - bgModelB[p] * (1 - aNorm)) / aNorm)),
        )
      }
    } else {
      data[idx + 3] = 255
    }
  }

  let centerInfo = null
  if (centerBbox) {
    centerInfo = centerNonTransparentBoundingBox(png)
  }

  assertCornersTransparent(png, fileName)

  const transparentFraction = transparentCount / totalPixels
  if (transparentFraction < 0.15 || transparentFraction > 0.99) {
    throw new Error(
      `${fileName} transparentFraction=${transparentFraction.toFixed(3)} outside [0.15, 0.99]`,
    )
  }

  const output = PNG.sync.write(png)
  fs.writeFileSync(filePath, output)
  return {
    file: fileName,
    width,
    height,
    transparentPct: Number((transparentFraction * 100).toFixed(2)),
    skipped: false,
    centerInfo,
  }
}

const results = [
  ...TARGET_FILES.map((file) => ({
    group: 'art',
    ...removeBackgroundFromPng(path.join(ART_DIR, file)),
  })),
  ...PART_FILES.map((file) => ({
    group: 'parts',
    ...removeBackgroundFromPng(path.join(PARTS_DIR, file), {
      centerBbox: file === 'compass-needle.png',
    }),
  })),
]
for (const res of results) {
  const centerSuffix = res.centerInfo
    ? ` centeredShift=(${res.centerInfo.shiftX},${res.centerInfo.shiftY})`
    : ''
  console.log(
    `OK [${res.group}] ${res.file} (${res.width}x${res.height}) transparent=${res.transparentPct}% cornersAlpha=0${centerSuffix}`,
  )
}
