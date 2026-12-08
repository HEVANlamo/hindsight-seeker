import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const require = createRequire(path.resolve(process.cwd(), 'apps/mobile/package.json'))
const { PNG } = require('pngjs')

const PARTS_DIR = path.resolve(process.cwd(), 'apps/mobile/assets/art/parts')
const BG_R = 245
const BG_G = 247
const BG_B = 251

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

function mix(a, b, t) {
  return a + (b - a) * t
}

function smoothstep(e0, e1, x) {
  const t = clamp01((x - e0) / (e1 - e0))
  return t * t * (3 - 2 * t)
}

function length2(x, y) {
  return Math.sqrt(x * x + y * y)
}

function length3(x, y, z) {
  return Math.sqrt(x * x + y * y + z * z)
}

function dot3(ax, ay, az, bx, by, bz) {
  return ax * bx + ay * by + az * bz
}

// Studio key (warm top-left), fill (cool right), rim (back-bottom-right)
const KEY_LEN = Math.hypot(-0.52, -0.66, 0.68)
const KEY_X = -0.52 / KEY_LEN
const KEY_Y = -0.66 / KEY_LEN
const KEY_Z = 0.68 / KEY_LEN

const FILL_LEN = Math.hypot(0.68, -0.22, 0.58)
const FILL_X = 0.68 / FILL_LEN
const FILL_Y = -0.22 / FILL_LEN
const FILL_Z = 0.58 / FILL_LEN

const RIM_LEN = Math.hypot(0.32, 0.58, -0.65)
const RIM_X = 0.32 / RIM_LEN
const RIM_Y = 0.58 / RIM_LEN
const RIM_Z = -0.65 / RIM_LEN

function shadeCeramic(nx, ny, nz, baseR, baseG, baseB, ao = 1, gloss = 0.24, edgeDist = 1) {
  const nLen = length3(nx, ny, nz) || 1
  const x = nx / nLen
  const y = ny / nLen
  const z = nz / nLen

  const nDotKey = dot3(x, y, z, KEY_X, KEY_Y, KEY_Z)
  const wrapKey = clamp01((nDotKey + 0.35) / 1.35)
  const nDotFill = clamp01((dot3(x, y, z, FILL_X, FILL_Y, FILL_Z) + 0.25) / 1.25)

  // Half-vector with view (0, 0, 1)
  const hx = KEY_X
  const hy = KEY_Y
  const hz = KEY_Z + 1
  const hLen = length3(hx, hy, hz) || 1
  const innerMask = smoothstep(0.0, 0.12, edgeDist)
  const spec = Math.pow(clamp01(dot3(x, y, z, hx / hLen, hy / hLen, hz / hLen)), 26) * gloss * innerMask

  const fresnel = Math.pow(1 - clamp01(z), 2.8)
  const rimShade = 1 - fresnel * 0.22 - (1 - innerMask) * 0.14

  const litR = (baseR * (0.48 + 0.46 * wrapKey + 0.14 * nDotFill) * ao * rimShade) + spec * 255 * 0.9
  const litG = (baseG * (0.50 + 0.45 * wrapKey + 0.16 * nDotFill) * ao * rimShade) + spec * 255 * 0.92
  const litB = (baseB * (0.54 + 0.43 * wrapKey + 0.19 * nDotFill) * ao * rimShade) + spec * 255 * 0.96

  return [clamp(litR, 0, 238), clamp(litG, 0, 241), clamp(litB, 0, 247)]
}

function shadeOpticalGlass(nx, ny, nz, coreR, coreG, coreB, rimR, rimG, rimB, thickness = 0.6, edgeDist = 1) {
  const nLen = length3(nx, ny, nz) || 1
  const x = nx / nLen
  const y = ny / nLen
  const z = nz / nLen

  const fresnel = 0.08 + 0.92 * Math.pow(1 - clamp01(z), 2.8)
  const nDotKey = clamp01((dot3(x, y, z, KEY_X, KEY_Y, KEY_Z) + 0.25) / 1.25)
  const nDotFill = clamp01((dot3(x, y, z, FILL_X, FILL_Y, FILL_Z) + 0.2) / 1.2)
  const nDotRim = clamp01(dot3(x, y, z, RIM_X, RIM_Y, RIM_Z))

  const hx = KEY_X
  const hy = KEY_Y
  const hz = KEY_Z + 1
  const hLen = length3(hx, hy, hz) || 1
  const innerMask = smoothstep(0.0, 0.14, edgeDist)
  const specSharp = Math.pow(clamp01(dot3(x, y, z, hx / hLen, hy / hLen, hz / hLen)), 64) * 0.88 * innerMask
  const specBroad = Math.pow(clamp01(dot3(x, y, z, hx / hLen, hy / hLen, hz / hLen)), 12) * 0.28 * innerMask

  // Softbox studio reflection strip top-left (kept inside rim so background BFS never breaches)
  const softbox = smoothstep(0.58, 0.88, -x * 0.7 - y * 0.7 + z * 0.35) * 0.38 * innerMask

  const transmit = 0.65 + 0.35 * (1 - thickness * 0.5)
  const edgeTint = 0.86 + 0.14 * innerMask
  const r = mix(coreR * (0.45 + 0.55 * nDotKey + 0.15 * nDotFill) * transmit, rimR * (0.68 + 0.25 * nDotRim), fresnel * 0.55) * edgeTint
    + (specSharp + specBroad + softbox) * 255
  const g = mix(coreG * (0.48 + 0.54 * nDotKey + 0.16 * nDotFill) * transmit, rimG * (0.70 + 0.24 * nDotRim), fresnel * 0.55) * edgeTint
    + (specSharp + specBroad + softbox) * 255
  const b = mix(coreB * (0.52 + 0.52 * nDotKey + 0.2 * nDotFill) * transmit, rimB * (0.72 + 0.22 * nDotRim), fresnel * 0.55) * edgeTint
    + (specSharp + specBroad + softbox) * 255

  return [clamp(r, 0, 255), clamp(g, 0, 255), clamp(b, 0, 255)]
}

function renderSupersampled(size, sampleFn) {
  const png = new PNG({ width: size, height: size })
  const offsets = [0.25, 0.75]
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sr = 0
      let sg = 0
      let sb = 0
      for (let oy = 0; oy < 2; oy += 1) {
        for (let ox = 0; ox < 2; ox += 1) {
          const u = ((px + offsets[ox]) / size) * 2 - 1
          const v = ((py + offsets[oy]) / size) * 2 - 1
          const [r, g, b] = sampleFn(u, v)
          sr += r
          sg += g
          sb += b
        }
      }
      const idx = (py * size + px) * 4
      png.data[idx] = Math.round(sr * 0.25)
      png.data[idx + 1] = Math.round(sg * 0.25)
      png.data[idx + 2] = Math.round(sb * 0.25)
      png.data[idx + 3] = 255
    }
  }
  return png
}

function writePart(filename, size, sampleFn) {
  const png = renderSupersampled(size, sampleFn)
  const outPath = path.join(PARTS_DIR, filename)
  fs.writeFileSync(outPath, PNG.sync.write(png))
  console.log(`Generated ${filename} (${size}x${size})`)
}

// Signed distance helpers
function sdRoundBox2D(x, y, bx, by, r) {
  const dx = Math.abs(x) - bx + r
  const dy = Math.abs(y) - by + r
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r
}

function sdShield2D(x, y) {
  const ay = (y + 0.08) * 0.88
  const halfW = 0.58 * (1 - 0.36 * smoothstep(-0.2, 0.72, ay)) - 0.26 * Math.pow(clamp01((ay - 0.15) / 0.65), 2.1)
  const topCurve = -0.56 + 0.06 * Math.cos(x * 2.5)
  const botTip = 0.64 - Math.abs(x) * 0.35
  const dx = Math.abs(x) - Math.max(0.02, halfW)
  const dyTop = topCurve - y
  const dyBot = y - botTip
  return Math.max(dx, dyTop, dyBot)
}

function sdTriangle2D(px, py, ax, ay, bx, by, cx, cy) {
  const e0x = bx - ax, e0y = by - ay
  const e1x = cx - bx, e1y = cy - by
  const e2x = ax - cx, e2y = ay - cy
  const v0x = px - ax, v0y = py - ay
  const v1x = px - bx, v1y = py - by
  const v2x = px - cx, v2y = py - cy

  const pq0 = clamp01((v0x * e0x + v0y * e0y) / (e0x * e0x + e0y * e0y))
  const pq1 = clamp01((v1x * e1x + v1y * e1y) / (e1x * e1x + e1y * e1y))
  const pq2 = clamp01((v2x * e2x + v2y * e2y) / (e2x * e2x + e2y * e2y))

  const d0 = (v0x - e0x * pq0) ** 2 + (v0y - e0y * pq0) ** 2
  const d1 = (v1x - e1x * pq1) ** 2 + (v1y - e1y * pq1) ** 2
  const d2 = (v2x - e2x * pq2) ** 2 + (v2y - e2y * pq2) ** 2

  const s = Math.sign(e0x * e2y - e0y * e2x)
  const minD = Math.min(d0, d1, d2)
  const inside =
    s * (v0x * e0y - v0y * e0x) >= 0 &&
    s * (v1x * e1y - v1y * e1x) >= 0 &&
    s * (v2x * e2y - v2y * e2x) >= 0
  return (inside ? -1 : 1) * Math.sqrt(minD)
}

function pointInTriBary(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax, v0y = cy - ay
  const v1x = bx - ax, v1y = by - ay
  const v2x = px - ax, v2y = py - ay
  const dot00 = v0x * v0x + v0y * v0y
  const dot01 = v0x * v1x + v0y * v1y
  const dot02 = v0x * v2x + v0y * v2y
  const dot11 = v1x * v1x + v1y * v1y
  const dot12 = v1x * v2x + v1y * v2y
  const invDenom = 1 / (dot00 * dot11 - dot01 * dot01)
  const u = (dot11 * dot02 - dot01 * dot12) * invDenom
  const v = (dot00 * dot12 - dot01 * dot02) * invDenom
  return [1 - u - v, v, u]
}

fs.mkdirSync(PARTS_DIR, { recursive: true })

// 1. pedestal-base.png (512x512)
writePart('pedestal-base.png', 512, (u, v) => {
  const rx = 0.72
  const ry = 0.26
  const topY = -0.02
  const botY = 0.17

  // Check top ellipse face
  const dTop = Math.hypot(u / rx, (v - topY) / ry)
  if (dTop <= 1) {
    const rimRing = smoothstep(0.76, 0.86, dTop) - smoothstep(0.92, 1.0, dTop)
    const recessAo = 0.92 + 0.08 * smoothstep(0.45, 0.88, dTop)
    const nx = u * 0.25 + rimRing * (u / rx) * 0.45
    const ny = (v - topY) * 0.55 - 0.22 + rimRing * ((v - topY) / ry) * 0.45
    const nz = 0.92
    const tint = dTop < 0.76 ? [214, 222, 236] : [226, 232, 244]
    return shadeCeramic(nx, ny, nz, tint[0], tint[1], tint[2], recessAo, 0.24, (1 - dTop) * 1.4)
  }

  // Check cylindrical side skirt below top ellipse
  if (Math.abs(u) <= rx) {
    const edgeYTop = topY + ry * Math.sqrt(Math.max(0, 1 - (u / rx) ** 2))
    const edgeYBot = botY + ry * Math.sqrt(Math.max(0, 1 - (u / rx) ** 2))
    if (v >= edgeYTop && v <= edgeYBot) {
      const nx = u / rx
      const ny = 0.15
      const nz = Math.sqrt(Math.max(0.05, 1 - nx * nx))
      const ao = 0.86 + 0.14 * (1 - (v - edgeYTop) / (edgeYBot - edgeYTop))
      const edgeDist = Math.min(1 - Math.abs(u) / rx, (edgeYBot - v) / 0.08)
      return shadeCeramic(nx, ny, nz, 212, 220, 234, ao, 0.18, edgeDist)
    }
  }

  return [BG_R, BG_G, BG_B]
})

// 2. shield-core.png (512x512)
writePart('shield-core.png', 512, (u, v) => {
  const dOuter = sdShield2D(u, v)
  if (dOuter <= 0) {
    const edge = clamp01(-dOuter / 0.08)
    const isTrim = dOuter > -0.055
    const ridgeX = u > 0 ? 0.34 : -0.34
    const nx = isTrim ? u * 1.4 : ridgeX + u * 0.45
    const ny = isTrim ? v * 1.1 : v * 0.55 - 0.18
    const nz = Math.sqrt(Math.max(0.1, 1 - Math.min(0.85, nx * nx + ny * ny) * 0.45))
    if (isTrim) {
      return shadeCeramic(nx, ny, nz, 206, 218, 236, 0.92, 0.24, edge * 0.3)
    }
    const gradT = clamp01((v + 0.55) / 1.15)
    const coreR = mix(52, 12, gradT)
    const coreG = mix(194, 126, gradT)
    const coreB = mix(248, 228, gradT)
    return shadeOpticalGlass(nx, ny, nz, coreR, coreG, coreB, 152, 218, 248, 0.45 + 0.35 * edge, edge)
  }
  return [BG_R, BG_G, BG_B]
})

// 3. vault-core.png (512x512) - isometric rounded emerald glass cube with ceramic bevel & dial
writePart('vault-core.png', 512, (u, v) => {
  // Raymarch a rounded box rotated iso
  const cosY = Math.cos(0.64), sinY = Math.sin(0.64)
  const cosX = Math.cos(0.46), sinX = Math.sin(0.46)

  const roX = 0, roY = 0, roZ = 2.6
  const rdX = u * 0.55, rdY = v * 0.55, rdZ = -1
  const rdLen = length3(rdX, rdY, rdZ)
  const dx = rdX / rdLen, dy = rdY / rdLen, dz = rdZ / rdLen

  function mapVault(px, py, pz) {
    // Rotate X then Y
    const y1 = py * cosX - pz * sinX
    const z1 = py * sinX + pz * cosX
    const x2 = px * cosY + z1 * sinY
    const z2 = -px * sinY + z1 * cosY
    const bx = 0.42, by = 0.42, bz = 0.42, r = 0.08
    const qx = Math.abs(x2) - bx + r
    const qy = Math.abs(y1) - by + r
    const qz = Math.abs(z2) - bz + r
    return (
      Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) +
      Math.min(Math.max(qx, qy, qz), 0) -
      r
    )
  }

  let t = 0
  let hit = false
  for (let i = 0; i < 42; i += 1) {
    const px = roX + dx * t
    const py = roY + dy * t
    const pz = roZ + dz * t
    const d = mapVault(px, py, pz)
    if (d < 0.002) {
      hit = true
      break
    }
    if (t > 4.2) break
    t += d
  }

  if (!hit) return [BG_R, BG_G, BG_B]

  const px = roX + dx * t
  const py = roY + dy * t
  const pz = roZ + dz * t
  const eps = 0.0025
  const nx = mapVault(px + eps, py, pz) - mapVault(px - eps, py, pz)
  const ny = mapVault(px, py + eps, pz) - mapVault(px, py - eps, pz)
  const nz = mapVault(px, py, pz + eps) - mapVault(px, py, pz - eps)

  // Local coords on rotated box for dial & ceramic edge frame
  const y1 = py * cosX - pz * sinX
  const z1 = py * sinX + pz * cosX
  const x2 = px * cosY + z1 * sinY
  const z2 = -px * sinY + z1 * cosY

  const onFrontFace = z2 > 0.37
  const onSideBevel = Math.max(Math.abs(x2), Math.abs(y1), Math.abs(z2)) > 0.38 &&
    (Math.abs(Math.abs(x2) - Math.abs(y1)) < 0.06 || Math.abs(Math.abs(y1) - Math.abs(z2)) < 0.06 || Math.abs(Math.abs(x2) - Math.abs(z2)) < 0.06)

  if (onFrontFace) {
    const dialR = Math.hypot(x2, y1)
    if (dialR < 0.19 && dialR > 0.13) {
      return shadeCeramic(nx, ny, nz, 232, 240, 248, 0.96, 0.35)
    }
    if (dialR <= 0.07) {
      return shadeCeramic(nx, ny, nz, 220, 230, 242, 0.92, 0.38)
    }
  }
  if (onSideBevel) {
    return shadeCeramic(nx, ny, nz, 224, 234, 244, 0.94, 0.25)
  }

  const grad = clamp01((y1 + 0.42) / 0.84)
  return shadeOpticalGlass(
    nx,
    ny,
    nz,
    mix(34, 6, grad),
    mix(211, 138, grad),
    mix(153, 102, grad),
    167,
    243,
    208,
    0.58,
  )
})

// 4. crane-core.png (512x512) - 3D faceted folded matte ivory ceramic origami crane
const CRANE_TRIS = [
  // [ax, ay, az, bx, by, bz, cx, cy, cz, [r,g,b]]
  // Left wing upper sunlit
  [-0.08, -0.05, 0.16, -0.68, -0.44, -0.08, -0.04, 0.18, 0.26, [232, 222, 204]],
  [-0.08, -0.05, 0.16, -0.54, -0.02, -0.04, -0.68, -0.44, -0.08, [220, 212, 198]],
  // Right wing upper
  [0.08, -0.04, 0.18, 0.06, 0.18, 0.26, 0.68, -0.34, -0.05, [224, 216, 202]],
  [0.08, -0.04, 0.18, 0.68, -0.34, -0.05, 0.48, 0.06, -0.02, [202, 200, 198]],
  // Center body diamond
  [-0.06, -0.06, 0.22, 0.06, -0.06, 0.22, 0.0, 0.28, 0.34, [234, 224, 206]],
  [-0.06, -0.06, 0.22, 0.0, 0.28, 0.34, -0.22, 0.18, 0.12, [208, 206, 204]],
  [0.06, -0.06, 0.22, 0.22, 0.18, 0.12, 0.0, 0.28, 0.34, [196, 198, 206]],
  // Neck & head (right-upward)
  [0.14, 0.12, 0.14, 0.36, -0.42, 0.18, 0.24, 0.16, 0.20, [226, 218, 204]],
  [0.36, -0.42, 0.18, 0.56, -0.34, 0.14, 0.38, -0.28, 0.16, [238, 152, 110]], // coral-gold beak accent
  // Tail (left-upward)
  [-0.14, 0.10, 0.12, -0.44, -0.42, 0.06, -0.24, 0.16, 0.14, [212, 208, 204]],
]

const CRANE_PRE = CRANE_TRIS.map((tri) => {
  const [ax, ay, az, bx, by, bz, cx, cy, cz, col] = tri
  const ux = bx - ax, uy = by - ay, uz = bz - az
  const vx = cx - ax, vy = cy - ay, vz = cz - az
  let nx = uy * vz - uz * vy
  let ny = uz * vx - ux * vz
  let nz = ux * vy - uy * vx
  if (nz < 0) {
    nx = -nx; ny = -ny; nz = -nz
  }
  const len = length3(nx, ny, nz) || 1
  return { ax, ay, az, bx, by, bz, cx, cy, cz, nx: nx / len, ny: ny / len, nz: nz / len, col }
})

writePart('crane-core.png', 512, (u, v) => {
  let bestZ = -999
  let hitTri = null
  let minEdge = 1
  for (let i = 0; i < CRANE_PRE.length; i += 1) {
    const t = CRANE_PRE[i]
    const [w0, w1, w2] = pointInTriBary(u, v, t.ax, t.ay, t.bx, t.by, t.cx, t.cy)
    if (w0 >= -0.002 && w1 >= -0.002 && w2 >= -0.002) {
      const z = w0 * t.az + w1 * t.bz + w2 * t.cz
      if (z > bestZ) {
        bestZ = z
        hitTri = t
        minEdge = Math.min(w0, w1, w2)
      }
    }
  }
  if (!hitTri) return [BG_R, BG_G, BG_B]
  return shadeCeramic(
    hitTri.nx,
    hitTri.ny,
    hitTri.nz,
    hitTri.col[0],
    hitTri.col[1],
    hitTri.col[2],
    0.94,
    0.16,
    clamp01(minEdge * 4),
  )
})

// 5. prism-core.png (512x512) - iridescent teal-to-cyan optical glass triangular prism
writePart('prism-core.png', 512, (u, v) => {
  // 3 visible faces of a tilted isometric triangular prism
  const top = [0.0, -0.66, 0.35]
  const left = [-0.58, 0.34, 0.15]
  const mid = [0.08, 0.46, 0.48]
  const right = [0.58, 0.18, 0.12]
  const bot = [0.04, 0.64, 0.22]

  const faces = [
    { tri: [top, left, mid], nx: -0.58, ny: -0.22, nz: 0.78, core: [20, 210, 198], rim: [165, 243, 252] },
    { tri: [top, mid, right], nx: 0.56, ny: -0.18, nz: 0.80, core: [14, 152, 205], rim: [196, 181, 253] },
    { tri: [left, bot, mid], nx: -0.25, ny: 0.72, nz: 0.65, core: [13, 130, 148], rim: [153, 246, 228] },
    { tri: [mid, bot, right], nx: 0.35, ny: 0.68, nz: 0.64, core: [45, 165, 224], rim: [186, 230, 253] },
  ]

  for (let i = 0; i < faces.length; i += 1) {
    const f = faces[i]
    const [a, b, c] = f.tri
    const [w0, w1, w2] = pointInTriBary(u, v, a[0], a[1], b[0], b[1], c[0], c[1])
    if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
      const edgeMin = Math.min(w0, w1, w2)
      const caustic = smoothstep(0.08, 0.0, edgeMin)
      const [r, g, bCol] = shadeOpticalGlass(
        f.nx + u * 0.18,
        f.ny + v * 0.18,
        f.nz,
        f.core[0],
        f.core[1],
        f.core[2],
        f.rim[0],
        f.rim[1],
        f.rim[2],
        0.55,
      )
      return [
        clamp(r + caustic * 45, 0, 255),
        clamp(g + caustic * 55, 0, 255),
        clamp(bCol + caustic * 65, 0, 255),
      ]
    }
  }
  return [BG_R, BG_G, BG_B]
})

// 6. orbit-shard-emerald.png (256x256)
writePart('orbit-shard-emerald.png', 256, (u, v) => {
  const top = [0, -0.68]
  const left = [-0.46, -0.06]
  const mid = [0.04, -0.02]
  const right = [0.46, -0.06]
  const bot = [0, 0.7]

  const facets = [
    { tri: [top, left, mid], nx: -0.45, ny: -0.45, nz: 0.77, c: [18, 178, 118] },
    { tri: [top, mid, right], nx: 0.48, ny: -0.42, nz: 0.77, c: [12, 162, 108] },
    { tri: [left, bot, mid], nx: -0.45, ny: 0.45, nz: 0.77, c: [10, 146, 98] },
    { tri: [mid, bot, right], nx: 0.48, ny: 0.45, nz: 0.75, c: [5, 120, 82] },
  ]
  for (let i = 0; i < facets.length; i += 1) {
    const f = facets[i]
    const [w0, w1, w2] = pointInTriBary(u, v, f.tri[0][0], f.tri[0][1], f.tri[1][0], f.tri[1][1], f.tri[2][0], f.tri[2][1])
    if (w0 >= 0 && w1 >= 0 && w2 >= 0) {
      const edge = clamp01(Math.min(w0, w1, w2) * 3.5)
      return shadeOpticalGlass(f.nx, f.ny, f.nz, f.c[0], f.c[1], f.c[2], 120, 224, 176, 0.48, edge)
    }
  }
  return [BG_R, BG_G, BG_B]
})

// 7. orbit-shard-gold.png (256x256)
writePart('orbit-shard-gold.png', 256, (u, v) => {
  const r = 0.62
  const d2 = u * u + v * v
  if (d2 <= r * r) {
    const nx = u / r
    const ny = v / r
    const nz = Math.sqrt(Math.max(0, 1 - nx * nx - ny * ny))
    const grad = clamp01((ny + 1) * 0.5)
    return shadeOpticalGlass(
      nx,
      ny,
      nz,
      mix(253, 217, grad),
      mix(210, 130, grad),
      mix(72, 16, grad),
      254,
      243,
      199,
      0.42,
    )
  }
  return [BG_R, BG_G, BG_B]
})

// 8. capsule-cup.png (512x512) - smooth matte white ceramic lower half-cup with hollow interior
writePart('capsule-cup.png', 512, (u, v) => {
  const rx = 0.44
  const rimY = 0.02
  const rimRy = 0.13
  const wallT = 0.065

  const inCupWidth = Math.abs(u) <= rx
  if (!inCupWidth) return [BG_R, BG_G, BG_B]

  const rimUpperY = rimY - rimRy * Math.sqrt(Math.max(0, 1 - (u / rx) ** 2))
  const rimLowerY = rimY + rimRy * Math.sqrt(Math.max(0, 1 - (u / rx) ** 2))
  const sideEdge = clamp01((rx - Math.abs(u)) / 0.06)

  const dOpening = Math.hypot(u / rx, (v - rimY) / rimRy)
  if (dOpening <= 1) {
    const innerRx = rx - wallT
    const innerRy = rimRy - wallT * 0.38
    const dInner = Math.hypot(u / innerRx, (v - (rimY + 0.01)) / innerRy)
    if (dInner <= 1) {
      const nx = -u / innerRx * 0.5
      const ny = -(v - rimY) / innerRy * 0.25
      const nz = 0.85
      const depthDark = 0.55 + 0.45 * smoothstep(0, 1, dInner)
      return shadeCeramic(nx, ny, nz, 174 * depthDark, 190 * depthDark, 214 * depthDark, 0.78, 0.14, 1)
    }
    return shadeCeramic(u * 0.5, (v - rimY) * 2.5 - 0.3, 0.9, 224, 231, 242, 0.95, 0.26, (1 - dOpening) * 2)
  }

  if (v >= rimLowerY) {
    const cylBot = 0.32
    if (v <= cylBot) {
      const nx = u / rx
      const nz = Math.sqrt(Math.max(0.06, 1 - nx * nx))
      return shadeCeramic(nx, 0.08, nz, 226, 232, 244, 0.95, 0.22, sideEdge)
    }
    const capY = (v - cylBot) / 0.42
    const rCap = Math.sqrt((u / rx) ** 2 + capY * capY)
    if (rCap <= 1) {
      const nx = u / rx
      const ny = capY
      const nz = Math.sqrt(Math.max(0.04, 1 - nx * nx - ny * ny))
      return shadeCeramic(nx, ny, nz, 224, 230, 242, 0.92, 0.22, clamp01((1 - rCap) * 5))
    }
  } else if (v >= rimUpperY && v < rimLowerY) {
    return shadeCeramic(u / rx, -0.35, 0.8, 224, 230, 242, 0.94, 0.24, sideEdge)
  }

  return [BG_R, BG_G, BG_B]
})

// 9. capsule-lid.png (512x512) - matching frosted optical-glass upper dome lid
writePart('capsule-lid.png', 512, (u, v) => {
  const rx = 0.44
  const rimY = 0.02
  const rimRy = 0.13
  if (Math.abs(u) > rx) return [BG_R, BG_G, BG_B]

  const rimLowerY = rimY + rimRy * Math.sqrt(Math.max(0, 1 - (u / rx) ** 2))
  const cylTop = -0.32
  const sideEdge = clamp01((rx - Math.abs(u)) / 0.08)

  if (v <= rimLowerY) {
    if (v >= cylTop) {
      const nx = u / rx
      const nz = Math.sqrt(Math.max(0.06, 1 - nx * nx))
      const grad = clamp01((v - cylTop) / (rimY - cylTop))
      const botEdge = clamp01((rimLowerY - v) / 0.06)
      return shadeOpticalGlass(
        nx,
        -0.1,
        nz,
        mix(76, 54, grad),
        mix(198, 178, grad),
        mix(238, 226, grad),
        162,
        226,
        248,
        0.46,
        Math.min(sideEdge, botEdge),
      )
    }
    const capY = (v - cylTop) / 0.42
    const rCap = Math.sqrt((u / rx) ** 2 + capY * capY)
    if (rCap <= 1) {
      const nx = u / rx
      const ny = capY
      const nz = Math.sqrt(Math.max(0.04, 1 - nx * nx - ny * ny))
      return shadeOpticalGlass(nx, ny, nz, 86, 206, 242, 168, 232, 250, 0.42, clamp01((1 - rCap) * 4.5))
    }
  }

  return [BG_R, BG_G, BG_B]
})

// 10. capsule-crystal.png (512x512) - glowing emerald-and-coral dual-tone crystal bar
writePart('capsule-crystal.png', 512, (u, v) => {
  // Elongated vertical hexagonal crystal bar
  const halfW = 0.22
  const halfH = 0.54
  const tipH = 0.22
  const absU = Math.abs(u)
  const absV = Math.abs(v)
  if (absU > halfW) return [BG_R, BG_G, BG_B]

  const maxV = halfH - (absU / halfW) * tipH
  if (absV <= maxV) {
    // 3 vertical facets
    let nx = 0
    if (u < -0.075) nx = -0.62
    else if (u > 0.075) nx = 0.62
    else nx = u * 1.4
    const ny = absV > halfH - tipH ? (v < 0 ? -0.45 : 0.45) : v * 0.18
    const nz = Math.sqrt(Math.max(0.15, 1 - nx * nx * 0.6 - ny * ny * 0.4))

    // Emerald top -> luminous gold/white center -> coral bottom
    const t = clamp01((v + maxV) / (2 * maxV))
    const coreR = t < 0.5 ? mix(16, 251, t * 2) : mix(251, 244, (t - 0.5) * 2)
    const coreG = t < 0.5 ? mix(214, 186, t * 2) : mix(186, 98, (t - 0.5) * 2)
    const coreB = t < 0.5 ? mix(142, 118, t * 2) : mix(118, 128, (t - 0.5) * 2)

    return shadeOpticalGlass(nx, ny, nz, coreR, coreG, coreB, 254, 240, 225, 0.5)
  }

  return [BG_R, BG_G, BG_B]
})

// 11. compass-casing.png (512x512) - top-down 3D chamfered white ceramic bezel + empty dial centered at (256, 256)
writePart('compass-casing.png', 512, (u, v) => {
  const cy = 0
  const dy = v - cy
  const r = Math.hypot(u, dy)

  // Top crown lug at 12 o'clock
  const crownDist = sdRoundBox2D(u, v + 0.81, 0.09, 0.075, 0.035)
  if (crownDist <= 0 && r > 0.7) {
    const nx = u / 0.11
    const ny = (v + 0.81) / 0.09
    const nz = Math.sqrt(Math.max(0.15, 1 - Math.min(0.8, nx * nx + ny * ny) * 0.5))
    return shadeCeramic(nx, ny, nz, 218, 226, 238, 0.94, 0.28, clamp01(-crownDist / 0.03))
  }

  const outerR = 0.74
  const innerR = 0.58
  if (r > outerR) return [BG_R, BG_G, BG_B]

  if (r >= innerR) {
    const ringT = (r - innerR) / (outerR - innerR)
    const profile = Math.sin(ringT * Math.PI)
    const radSlope = Math.cos(ringT * Math.PI)
    const nx = (u / (r || 1)) * radSlope * 0.85
    const ny = (dy / (r || 1)) * radSlope * 0.85
    const nz = Math.max(0.25, profile)
    const ao = ringT < 0.12 ? 0.86 + ringT : 0.96
    return shadeCeramic(nx, ny, nz, 228, 235, 246, ao, 0.28, clamp01((outerR - r) / 0.04))
  }

  const dialAo = 0.91 + 0.09 * smoothstep(0, innerR, innerR - r)
  let baseR = 236, baseG = 241, baseB = 249

  if (r >= 0.45 && r <= 0.54) {
    const ang = Math.atan2(u, -dy)
    const step = (Math.PI * 2) / 12
    const nearest = Math.round(ang / step) * step
    const arcDist = Math.abs(ang - nearest) * r
    const isCardinal = Math.round(Math.abs(nearest / step)) % 3 === 0
    const tickHalfW = isCardinal ? 0.015 : 0.008
    if (arcDist <= tickHalfW && (isCardinal || r >= 0.48)) {
      const isNorth = Math.abs(ang) < 0.2
      if (isNorth) {
        baseR = 22; baseG = 163; baseB = 74
      } else {
        baseR = 148; baseG = 163; baseB = 184
      }
    }
  }

  if (r <= 0.045) {
    return shadeCeramic(u * 8, dy * 8, 0.9, 212, 222, 236, 0.92, 0.35, 1)
  }

  return shadeCeramic(u * 0.12, dy * 0.12, 0.99, baseR, baseG, baseB, dialAo, 0.14, 1)
})

// 12. compass-needle.png (512x512) - faceted diamond needle pointing straight UP (emerald) & DOWN (coral)
writePart('compass-needle.png', 512, (u, v) => {
  const halfLen = 0.66
  const halfW = 0.115
  const hubR = 0.075

  // Center brushed ceramic pivot cap
  const rCenter = Math.hypot(u, v)
  if (rCenter <= hubR) {
    const nx = u / hubR
    const ny = v / hubR
    const nz = Math.sqrt(Math.max(0.15, 1 - nx * nx * 0.7 - ny * ny * 0.7))
    if (rCenter > hubR * 0.62) {
      return shadeCeramic(nx, ny, nz, 216, 224, 236, 0.95, 0.38)
    }
    return shadeCeramic(nx, ny, nz, 245, 247, 251, 0.98, 0.42)
  }

  // Diamond needle bounds: |u|/halfW + |v|/halfLen <= 1
  const diamond = Math.abs(u) / halfW + Math.abs(v) / halfLen
  if (diamond <= 1) {
    const isNorth = v < 0
    const nx = u >= 0 ? 0.68 : -0.68
    const ny = isNorth ? -0.18 : 0.18
    const nz = 0.71
    if (isNorth) {
      return shadeOpticalGlass(nx, ny, nz, 22, 195, 118, 167, 243, 208, 0.42)
    }
    return shadeOpticalGlass(nx, ny, nz, 248, 113, 128, 254, 205, 211, 0.42)
  }

  return [BG_R, BG_G, BG_B]
})
