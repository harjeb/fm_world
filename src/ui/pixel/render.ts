import { sampleHighlight3DFrame, type ActorPose3D, type Highlight3DClip } from '../../game/highlight-3d.ts'
import { ripple, type Vec3 } from '../../game/penalty/net.ts'

export const palettes = [
  ['040a06', '0e3b1f', '16803d', '4ade80', 'dcfce7'],
  ['0f380f', '306230', '588c58', '8bac0f', '9bbc0f'],
  ['081c0c', '14532d', '22c55e', 'ef4444', 'f8fafc'],
  ['0d0702', '452305', 'b45309', 'fbbf24', 'fef3c7'],
].map((row) => row.map((hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16))))

type Point = [number, number, number]
const mix = (a: number, b: number, u: number) => a + (b - a) * u
const clamp = (u: number) => Math.min(1, Math.max(0, u))
const xyz = ({ x, y, z }: Vec3): Point => [x, y, z]

export function renderPixels(buf: Uint8Array, w: number, c: Highlight3DClip, t: number, cam: number, trail = true) {
  const h = (w * 9) / 16,
    frame = sampleHighlight3DFrame(c, t),
    ball = frame.ball
  const rel = t - c.leadInSec

  const follow = clamp((rel + 0.15) / (c.flightSec + 0.34))
  const lead = mix(0.48, 1, follow)
  const bx = mix(ball.x, c.spot.x, 1 - lead),
    bz = mix(ball.z, c.spot.z, 1 - lead)
  // Keep the tracking rig on one side of the goal line after impact.
  const panZ = cam === 1 ? Math.max(0.5, bz * 0.6) : Math.max(0.6, bz)
  const side = c.spot.x > 0 ? -1 : 1
  const dx = cam === 2 ? 11 : cam === 1 ? side * 9 : side * 4
  const dz = cam === 2 ? 0 : cam === 1 ? -1 - panZ : 9
  const dy = cam === 1 ? 0.9 : cam === 2 ? 1.6 : 4
  const len = Math.hypot(dx, dz),
    d = Math.hypot(len, dy)
  const ax = dx / len,
    az = dz / len,
    tilt = dy / d,
    flat = len / d
  const focusY = Math.max(0.96, ball.y * 0.52)
  function project([x, y, z]: Point): Point {
    x -= bx
    y -= focusY
    z -= panZ
    const along = x * ax + z * az
    const depth = d - along * flat - y * tilt
    const k = (h * 1.57) / Math.max(0.3, depth)
    return [Math.round(w / 2 + (x * az - z * ax) * k), Math.round(h / 2 - (y * flat - along * tilt) * k), depth]
  }
  function line(a: Point, b: Point, color: number, r = 0) {
    if (a[2] < 0.3 || b[2] < 0.3) return
    const n = Math.max(1, Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]))
    for (let j = 0; j <= n; j++) {
      const x = Math.round(mix(a[0], b[0], j / n)),
        y = Math.round(mix(a[1], b[1], j / n))
      for (let v = -r; v <= r; v++)
        for (let p = -r; p <= r; p++) {
          if (p * p + v * v <= r * r && x + p >= 0 && x + p < w && y + v >= 0 && y + v < h)
            buf[(y + v) * w + x + p] = color
        }
    }
  }
  const stroke = (a: Point, b: Point, col: number, r = 0) => line(project(a), project(b), col, r)
  buf.fill(0)
  // Floodlit stands beyond the pitch.
  for (let y = 0; y < h * 0.29; y++)
    for (let x = 0; x < w; x++) {
      const hash = (x * 197 + y * 71 + x * y * 17) % 113
      if (hash < 13) buf[y * w + x] = hash < 2 ? 2 : 1
    }
  for (let z = -2; z < 36; z += 2)
    for (let x = -32; x < 32; x += 2) {
      const p = project([x, 0, z])
      line(p, p, 1)
    }
  for (const [width, depth] of [
    [30, 0],
    [20, 16.5],
    [9.16, 5.5],
  ]) {
    for (let i = -width; i < width; i++) stroke([i, 0, depth], [i + 1, 0, depth], 2)
    for (const s of [-width, width]) stroke([s, 0, 0], [s, 0, depth], 2)
  }
  const net = (x: number, y: number): Point => {
    const hit = frame.netHit
    const k = hit ? ripple(Math.hypot(x - hit.point.x, y - hit.point.y), frame.sinceImpact - hit.delay, hit.speed) : 0
    return [x, y, -1.48 - k]
  }
  for (let i = 0; i <= 24; i++)
    for (let j = 0; j <= 8; j++) {
      const x = -3.66 + i * 0.305,
        y = j * 0.305
      if (i) stroke(net(x - 0.305, y), net(x, y), 1)
      if (j) stroke(net(x, y - 0.305), net(x, y), 1)
      if (!i || i === 24 || j === 8) stroke(net(x, y), [x, y, 0], 1)
    }
  for (const x of [-3.66, 3.66]) stroke([x, 0, 0], [x, 2.44, 0], 3)
  stroke([-3.66, 2.44, 0], [3.66, 2.44, 0], 3)

  const layers: { depth: number; paint: () => void }[] = []
  function actor(p: ActorPose3D, height: number, home: boolean, shooter = false) {
    if (!p.visible) return
    const scale = height / 178
    const run = p.mode === 'sprint' ? Math.sin(p.phase * 2 * Math.PI) : 0
    const kick = shooter && c.kind !== 'header_goal' && Math.abs(rel) < 0.37
    const kickSide = c.bodyPart === 'left' ? -1 : 1
    const jump = p.mode === 'header_jump'
    const lean = jump ? 0.24 * Math.sin((p.phase - 0.5) * Math.PI) : 0.1
    const celebrate = p.mode === 'celebrate'
    const sn = Math.sin(p.yaw),
      cs = Math.cos(p.yaw)
    const offset = kick && kickSide < 0 ? 0.28 * clamp(1 - Math.abs(rel) / 0.37) : 0
    function pt(x: number, y: number, f = 0): Point {
      return project([p.x + offset + (x * cs - f * sn) * scale, p.lift + y * scale, p.z - (x * sn + f * cs) * scale])
    }
    const root = pt(0, 1)
    if (root[2] < 1 || root[0] < -h || root[0] > w + h) return
    const unit = (h * 1.57 * scale) / root[2]
    const r = Math.max(1, Math.round(unit * 0.066))
    line(pt(-0.32, -p.lift / scale), pt(0.32, -p.lift / scale), 1, r)
    layers.push({
      depth: root[2],
      paint() {
        const parts: [Point, Point, number, number][] = []
        const shirt = home ? 3 : 2
        for (const s of [-1, 1]) {
          const active = kick && s === kickSide
          const swing = active
            ? Math.sin((Math.max(-1, Math.min(1, (rel + 0.04) * 9)) * Math.PI) / 2) * clamp((0.37 - rel) * 4)
            : run * s * 0.58
          const hip = pt(s * 0.105, 0.93)
          const knee = pt(s * 0.12, 0.52 + 0.2 * Math.abs(swing), swing * 0.49 + 0.08)
          const ankle = pt(s * 0.14, 0.09 + 0.45 * swing * swing + (jump ? 0.2 : 0), swing * 0.73 - (jump ? 0.32 : 0))
          const toe =
            active && Math.abs(rel) < 0.045
              ? project([c.spot.x, 0.11, c.spot.z + 0.12])
              : pt(s * 0.14, 0.06 + 0.45 * swing * swing + (jump ? 0.2 : 0), swing * 0.73 + 0.16 - (jump ? 0.32 : 0))
          parts.push([hip, knee, shirt, r], [knee, ankle, 3, r], [ankle, toe, 4, r])
          const elbow = pt(s * (celebrate ? 0.43 : kick ? 0.4 : 0.28), celebrate ? 1.72 : 1.17, -run * s * 0.26)
          parts.push(
            [pt(s * 0.17, 1.45, lean), elbow, shirt, r],
            [
              elbow,
              pt(
                s * (celebrate ? 0.55 : kick ? 0.61 : 0.31),
                celebrate ? 1.98 : kick ? 1.17 : 1.02,
                0.18 - run * s * 0.42,
              ),
              4,
              r,
            ],
          )
        }
        const head = pt(0, 1.65, lean * 1.4)
        parts.push(
          [pt(0, 0.94), pt(0, 1.4, lean), shirt, 2 * r],
          [pt(0, 0.92), pt(0, 1), 2, 2 * r],
          [pt(0, 1.52, lean), head, 4, r],
          [head, pt(0, 1.72, lean * 1.4), 2, r],
        )
        if (!home) parts.push([pt(0, 1.22, lean * 0.6), pt(0, 1.4, lean), 4, 0])
        for (const border of [1, 0]) for (const [a, b, col, size] of parts) line(a, b, border ? 0 : col, size + border)
      },
    })
  }
  const home = c.side === 'home'
  actor(frame.striker, c.striker.height, home, true)
  if (c.assister) actor(frame.assister, c.assister.height, home)
  frame.defenders.forEach((p, i) => actor(p, c.defenders[i]?.height ?? 178, !home))
  const { body, left, right, landed } = frame.keeperPose
  const dive = clamp(Math.abs(body.x) * 0.62 + landed)
  const dir = Math.sign(body.x) || 1
  const torso: Point = [body.x - dir * dive * 0.34, body.y, 0.32]
  const head: Point = [body.x + dir * dive * 0.19, body.y + 0.56 * (1 - dive) + 0.12, 0.32]
  layers.push({
    depth: project(torso)[2],
    paint() {
      const r = Math.max(1, Math.round((h * 0.11) / Math.max(2, project(torso)[2])))
      for (const border of [1, 0]) {
        for (const s of [-1, 1]) {
          const glove = s < 0 ? left : right
          const shoulder: Point = [body.x + s * 0.19 * (1 - dive), body.y + 0.34 * (1 - dive), 0.38]
          const elbow: Point = [glove.x + dir * dive * 0.22 + s * 0.1, glove.y - 0.18, 0.44]
          stroke(
            torso,
            [body.x + s * 0.28 - dir * dive * 0.9, Math.max(0.08, body.y - 0.98 + 0.68 * dive), 0.38],
            border ? 0 : 3,
            r + border,
          )
          stroke(shoulder, elbow, border ? 0 : 3, r + border)
          stroke(elbow, [glove.x + dir * dive * 0.55, glove.y, 0.55], border ? 0 : 4, r + border)
        }
        stroke(torso, head, border ? 0 : 2, 2 * r + border)
        stroke(head, head, border ? 0 : 4, r + border)
      }
    },
  })
  layers.sort((a, b) => b.depth - a.depth).forEach((l) => l.paint())
  if (trail) for (const p of frame.trail) stroke(xyz(p), xyz(p), 2)
  const b = project(xyz(ball)),
    radius = Math.max(1, Math.min(6, Math.round((h * 0.17) / b[2])))
  line(b, b, 0, radius + 1)
  line(b, b, 4, radius)
}
