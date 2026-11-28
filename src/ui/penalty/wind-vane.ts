import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { clamp } from '../../game/penalty/practice.ts'

const SOCK_RINGS = 12
const SOCK_SIDES = 12
const FLAG_SEGS_U = 10
const FLAG_SEGS_V = 4

function paintGeoColor(geo: T.BufferGeometry, colorHex: number): T.BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo
  g.deleteAttribute('uv')
  const count = g.attributes.position.count
  const cols = new Float32Array(count * 3)
  const c = new T.Color(colorHex)
  for (let i = 0; i < count; i++) {
    cols[i * 3] = c.r
    cols[i * 3 + 1] = c.g
    cols[i * 3 + 2] = c.b
  }
  g.setAttribute('color', new T.BufferAttribute(cols, 3))
  geo.dispose()
  return g
}

/**
 * Corner 3D Wind Vane / Windsock + Cardinal Compass rendered inside a mini Three.js viewport,
 * synced with the main camera azimuth so wind direction always matches the 3D pitch view.
 */
export function createWindsock3D() {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(34, 1, 0.1, 20)

  const hemi = new T.HemisphereLight(0xeef6ff, 0x26384a, 2.0)
  const key = new T.DirectionalLight(0xfff4e0, 1.9)
  key.position.set(2.5, 4.2, 3.0)
  const rim = new T.DirectionalLight(0x88ccff, 0.95)
  rim.position.set(-2.5, 2.4, -2.5)
  scene.add(hemi, key, rim)

  const root = new T.Group()
  scene.add(root)

  const geometries: T.BufferGeometry[] = []
  const materials: T.Material[] = []
  const ownGeo = <G extends T.BufferGeometry>(g: G) => {
    geometries.push(g)
    return g
  }
  const ownMat = <M extends T.Material>(m: M) => {
    materials.push(m)
    return m
  }

  const metalMat = ownMat(new T.MeshStandardMaterial({ color: 0xcfdce8, roughness: 0.35, metalness: 0.65 }))
  const staticCompassMat = ownMat(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.44, metalness: 0.35 }))
  const vaneArrowMat = ownMat(new T.MeshStandardMaterial({ color: 0xcdf33f, roughness: 0.32, metalness: 0.25 }))

  // Merge compass disc, cardinal ticks, mast pole & finial into a single static draw call
  const baseDisc = new T.CylinderGeometry(0.56, 0.58, 0.03, 24)
  baseDisc.translate(0, -0.02, 0)
  const outerRim = new T.TorusGeometry(0.57, 0.018, 6, 28)
  outerRim.rotateX(Math.PI / 2)
  const staticParts: T.BufferGeometry[] = [
    paintGeoColor(baseDisc, 0x162434),
    paintGeoColor(outerRim, 0x8fb4d4),
  ]
  for (const [x, z, rotY, isNorth] of [
    [0, -0.51, 0, true],
    [0, 0.51, 0, false],
    [0.51, 0, Math.PI / 2, false],
    [-0.51, 0, Math.PI / 2, false],
  ] as const) {
    const tick = new T.BoxGeometry(0.032, 0.02, 0.11)
    if (rotY) tick.rotateY(rotY)
    tick.translate(x, 0.008, z)
    staticParts.push(paintGeoColor(tick, isNorth ? 0xff6b5b : 0x8fb4d4))
  }
  const pole = new T.CylinderGeometry(0.024, 0.03, 0.96, 8)
  pole.translate(0, 0.46, 0)
  const finial = new T.SphereGeometry(0.042, 10, 8)
  finial.translate(0, 0.96, 0)
  staticParts.push(paintGeoColor(pole, 0xcfdce8), paintGeoColor(finial, 0xcfdce8))

  const compassGeo = ownGeo(mergeGeometries(staticParts, false)!)
  for (const g of staticParts) g.dispose()
  root.add(new T.Mesh(compassGeo, staticCompassMat))

  // Merge arrow shaft, cone head & fin into a single draw call
  const shaft = new T.CylinderGeometry(0.012, 0.012, 0.44, 6)
  shaft.rotateX(Math.PI / 2)
  const head = new T.ConeGeometry(0.042, 0.11, 8)
  head.rotateX(Math.PI / 2)
  head.translate(0, 0, 0.25)
  const tail = new T.BoxGeometry(0.012, 0.09, 0.11)
  tail.translate(0, 0.02, -0.2)
  const arrowParts = [shaft, head, tail].map((g) => {
    const ni = g.index ? g.toNonIndexed() : g
    ni.deleteAttribute('uv')
    if (ni !== g) g.dispose()
    return ni
  })
  const arrowGeo = ownGeo(mergeGeometries(arrowParts, false)!)
  for (const g of arrowParts) g.dispose()
  const arrowGroup = new T.Mesh(arrowGeo, vaneArrowMat)
  arrowGroup.position.y = 0.95
  root.add(arrowGroup)

  // Segmented 3D windsock cone with analytical per-ring normals (zero per-frame computeVertexNormals)
  const sockGeo = ownGeo(new T.BufferGeometry())
  const vertCount = (SOCK_RINGS + 1) * (SOCK_SIDES + 1)
  const positions = new Float32Array(vertCount * 3)
  const normals = new Float32Array(vertCount * 3)
  const colors = new Float32Array(vertCount * 3)
  const indices: number[] = []
  const orange = new T.Color('#ff6a1a')
  const white = new T.Color('#f4f8fc')

  for (let r = 0; r <= SOCK_RINGS; r++) {
    const stripe = Math.floor((r / SOCK_RINGS) * 5) % 2 === 0
    const col = stripe ? orange : white
    for (let s = 0; s <= SOCK_SIDES; s++) {
      const idx = r * (SOCK_SIDES + 1) + s
      colors[idx * 3] = col.r
      colors[idx * 3 + 1] = col.g
      colors[idx * 3 + 2] = col.b
      normals[idx * 3 + 1] = 1
      if (r < SOCK_RINGS && s < SOCK_SIDES) {
        const a = idx
        const b = a + SOCK_SIDES + 1
        indices.push(a, b, a + 1, a + 1, b, b + 1)
      }
    }
  }
  const posAttr = new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage)
  const normAttr = new T.BufferAttribute(normals, 3).setUsage(T.DynamicDrawUsage)
  sockGeo.setAttribute('position', posAttr)
  sockGeo.setAttribute('normal', normAttr)
  sockGeo.setAttribute('color', new T.BufferAttribute(colors, 3))
  sockGeo.setIndex(indices)

  const sockMat = ownMat(
    new T.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.05,
      side: T.DoubleSide,
    }),
  )
  const sockMesh = new T.Mesh(sockGeo, sockMat)
  sockMesh.frustumCulled = false
  root.add(sockMesh)

  // Hoop ring connecting windsock mouth to mast
  const hoop = new T.Mesh(ownGeo(new T.TorusGeometry(0.108, 0.011, 5, 16)), metalMat)
  root.add(hoop)

  // Precomputed cos/sin LUT for windsock cross-section
  const ringCos = new Float32Array(SOCK_SIDES + 1)
  const ringSin = new Float32Array(SOCK_SIDES + 1)
  for (let s = 0; s <= SOCK_SIDES; s++) {
    const theta = (s / SOCK_SIDES) * Math.PI * 2
    ringCos[s] = Math.cos(theta)
    ringSin[s] = Math.sin(theta)
  }

  const camFwd = new T.Vector3()
  let lastYaw = 0

  function update(timeSec: number, windX: number, windZ: number, mainCamera: T.Camera) {
    const speed = Math.hypot(windX, windZ)
    const hasWind = speed > 0.15
    const lift = clamp(speed / 16, 0, 1)
    const dirX = hasWind ? windX / speed : 0
    const dirZ = hasWind ? windZ / speed : -1

    if (hasWind) {
      lastYaw = Math.atan2(dirX, dirZ)
    }
    arrowGroup.rotation.y = lastYaw + (hasWind ? Math.sin(timeSec * (3.2 + speed * 0.2)) * 0.045 * lift : 0)
    arrowGroup.visible = hasWind

    const anchorX = dirX * 0.11
    const anchorY = 0.78
    const anchorZ = dirZ * 0.11
    hoop.position.set(anchorX, anchorY, anchorZ)
    hoop.rotation.set(0, lastYaw, 0)

    const sockLen = 0.68
    const perpX = dirZ
    const perpZ = -dirX
    const horizFactor = 0.12 + 0.88 * Math.pow(lift, 0.78)
    const droopFactor = Math.sqrt(Math.max(0.02, 1 - horizFactor * horizFactor))
    const waveSpeed = 3.5 + speed * 0.58
    const waveAmp = hasWind ? 0.018 + 0.058 * lift : 0.005

    for (let r = 0; r <= SOCK_RINGS; r++) {
      const u = r / SOCK_RINGS
      const sway = Math.sin(u * 7.2 - timeSec * waveSpeed) * waveAmp * u * u
      const bob = Math.cos(u * 5.4 - timeSec * waveSpeed * 1.15) * waveAmp * 0.65 * u * u
      const sag = (1 - lift * 0.76) * 0.14 * u * u

      const cx = anchorX + dirX * (sockLen * horizFactor * u) + perpX * sway
      const cy = anchorY - sockLen * droopFactor * u - sag + bob
      const cz = anchorZ + dirZ * (sockLen * horizFactor * u) + perpZ * sway

      const tx = dirX * horizFactor
      const ty = -droopFactor - sag * 1.4
      const tz = dirZ * horizFactor
      const tLen = Math.hypot(tx, ty, tz) || 1
      const ntx = tx / tLen
      const nty = ty / tLen
      const ntz = tz / tLen

      let ux = -ntx * nty
      let uy = 1 - nty * nty
      let uz = -ntz * nty
      const uLen = Math.hypot(ux, uy, uz)
      if (uLen < 1e-4) {
        ux = 0
        uy = 0
        uz = 1
      } else {
        ux /= uLen
        uy /= uLen
        uz /= uLen
      }

      const inflate = 0.58 + 0.42 * lift
      const radius = 0.105 * (1 - 0.58 * u) * inflate * (1 + Math.sin(timeSec * waveSpeed * 1.4 - u * 5) * 0.07 * lift)

      for (let s = 0; s <= SOCK_SIDES; s++) {
        const c = ringCos[s]
        const sn = ringSin[s]
        const nx = perpX * c + ux * sn
        const ny = uy * sn
        const nz = perpZ * c + uz * sn
        const o = (r * (SOCK_SIDES + 1) + s) * 3
        positions[o] = cx + nx * radius
        positions[o + 1] = cy + ny * radius
        positions[o + 2] = cz + nz * radius
        normals[o] = nx
        normals[o + 1] = ny
        normals[o + 2] = nz
      }
    }
    posAttr.needsUpdate = true
    normAttr.needsUpdate = true

    mainCamera.getWorldDirection(camFwd)
    const flatLen = Math.hypot(camFwd.x, camFwd.z) || 1
    const fx = camFwd.x / flatLen
    const fz = camFwd.z / flatLen
    const dist = 2.45
    camera.position.set(-fx * dist, 1.38, -fz * dist)
    camera.lookAt(0, 0.46, 0)
    camera.updateMatrixWorld()
  }

  return {
    scene,
    camera,
    update,
    dispose() {
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
    },
  }
}

/**
 * Two 3D touchline flags placed near the goal line corners so players see
 * real-time 3D wind direction and strength directly on the stadium pitch.
 */
export function createPitchWindFlags(accentColor: string) {
  const group = new T.Group()
  const geometries: T.BufferGeometry[] = []
  const materials: T.Material[] = []

  const poleGeo = new T.CylinderGeometry(0.025, 0.028, 1.45, 8)
  poleGeo.translate(0, 0.725, 0)
  const capGeo = new T.SphereGeometry(0.04, 8, 6)
  capGeo.translate(0, 1.46, 0)
  const mergedPoleGeo = mergeGeometries([poleGeo, capGeo].map((g) => g.deleteAttribute('uv')), false)!
  poleGeo.dispose()
  capGeo.dispose()
  const poleMat = new T.MeshStandardMaterial({ color: 0xf4f6f0, roughness: 0.45 })
  const flagMat = new T.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.68,
    side: T.DoubleSide,
  })
  geometries.push(mergedPoleGeo)
  materials.push(poleMat, flagMat)

  const flagEntries: {
    posAttr: T.BufferAttribute
    normAttr: T.BufferAttribute
    positions: Float32Array
    normals: Float32Array
    phaseOffset: number
  }[] = []

  const flagColor = new T.Color('#cdf33f').lerp(new T.Color(accentColor), 0.32)
  const stripeColor = new T.Color('#ffffff')

  for (const [idxFlag, px] of [
    [0, -9.6],
    [1, 9.6],
  ] as const) {
    const holder = new T.Group()
    holder.position.set(px, 0, 0.05)

    const pole = new T.Mesh(mergedPoleGeo, poleMat)
    pole.castShadow = false
    holder.add(pole)

    const vertCount = (FLAG_SEGS_U + 1) * (FLAG_SEGS_V + 1)
    const positions = new Float32Array(vertCount * 3)
    const normals = new Float32Array(vertCount * 3)
    const colors = new Float32Array(vertCount * 3)
    const indices: number[] = []
    for (let u = 0; u <= FLAG_SEGS_U; u++) {
      for (let v = 0; v <= FLAG_SEGS_V; v++) {
        const i = u * (FLAG_SEGS_V + 1) + v
        const col = v === 2 ? stripeColor : flagColor
        colors[i * 3] = col.r
        colors[i * 3 + 1] = col.g
        colors[i * 3 + 2] = col.b
        normals[i * 3 + 2] = 1
        if (u < FLAG_SEGS_U && v < FLAG_SEGS_V) {
          const a = i
          const b = a + FLAG_SEGS_V + 1
          indices.push(a, b, a + 1, a + 1, b, b + 1)
        }
      }
    }
    const geo = new T.BufferGeometry()
    const posAttr = new T.BufferAttribute(positions, 3).setUsage(T.DynamicDrawUsage)
    const normAttr = new T.BufferAttribute(normals, 3).setUsage(T.DynamicDrawUsage)
    geo.setAttribute('position', posAttr)
    geo.setAttribute('normal', normAttr)
    geo.setAttribute('color', new T.BufferAttribute(colors, 3))
    geo.setIndex(indices)
    geometries.push(geo)

    const mesh = new T.Mesh(geo, flagMat)
    mesh.castShadow = false
    mesh.frustumCulled = false
    holder.add(mesh)
    group.add(holder)

    flagEntries.push({ posAttr, normAttr, positions, normals, phaseOffset: idxFlag * 1.7 })
  }

  function update(timeSec: number, windX: number, windZ: number) {
    const speed = Math.hypot(windX, windZ)
    const hasWind = speed > 0.15
    const lift = clamp(speed / 15, 0, 1)
    const dirX = hasWind ? windX / speed : 0
    const dirZ = hasWind ? windZ / speed : -1
    const perpX = dirZ
    const perpZ = -dirX

    const flagLen = 0.68
    const flagHeight = 0.4
    const horiz = 0.1 + 0.9 * Math.pow(lift, 0.78)
    const droop = Math.sqrt(Math.max(0.02, 1 - horiz * horiz))
    const waveSpeed = 4.5 + speed * 0.62
    const waveAmp = hasWind ? 0.02 + 0.075 * lift : 0.004

    for (const f of flagEntries) {
      for (let iu = 0; iu <= FLAG_SEGS_U; iu++) {
        const u = iu / FLAG_SEGS_U
        const phase = u * 6.5 - timeSec * waveSpeed + f.phaseOffset
        const flutter = Math.sin(phase) * waveAmp * u
        const dFlutter = (Math.cos(phase) * 6.5 * u + Math.sin(phase)) * (waveAmp / flagLen)
        const nxRaw = perpX - dirX * dFlutter
        const nzRaw = perpZ - dirZ * dFlutter
        const nLen = Math.hypot(nxRaw, 0.12, nzRaw) || 1
        const nx = nxRaw / nLen
        const ny = 0.12 / nLen
        const nz = nzRaw / nLen
        const sag = (1 - lift * 0.8) * 0.11 * u * u
        for (let iv = 0; iv <= FLAG_SEGS_V; iv++) {
          const v = iv / FLAG_SEGS_V
          const o = (iu * (FLAG_SEGS_V + 1) + iv) * 3
          const taper = 1 - u * 0.22
          const topY = 1.42
          const verticalOffset = (0.5 - v) * flagHeight * taper + (v - 0.5) * 0.06 * (1 - lift)
          f.positions[o] = dirX * (flagLen * horiz * u) + perpX * flutter
          f.positions[o + 1] =
            topY - flagHeight * 0.5 + verticalOffset - flagLen * droop * u - sag + flutter * 0.25 * (1 - lift)
          f.positions[o + 2] = dirZ * (flagLen * horiz * u) + perpZ * flutter
          f.normals[o] = nx
          f.normals[o + 1] = ny
          f.normals[o + 2] = nz
        }
      }
      f.posAttr.needsUpdate = true
      f.normAttr.needsUpdate = true
    }
  }

  return {
    group,
    update,
    dispose() {
      for (const g of geometries) g.dispose()
      for (const m of materials) m.dispose()
    },
  }
}
