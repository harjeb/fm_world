import { pixelClips } from '../../game/pixel/replay.ts'
import type { MatchRecord } from '../../game/types.ts'
import { palettes, renderPixels } from './render.ts'
import './player.css'

export function openPixel(record: MatchRecord, goal: number | undefined, onClose: () => void) {
  const clips = pixelClips(record)
  if (!clips.length) throw Error('本场没有可重演的镜头')
  let index = goal === undefined ? 0 : clips.findIndex((c) => c.goalIndex === goal)
  if (index < 0) throw Error('找不到这粒进球')
  const d = document.createElement('dialog')
  d.className = 'pixel-player'
  d.innerHTML = `<header>像素高光　<small>战报重演</small><button>关闭</button></header>
 <strong></strong><section><canvas></canvas><b></b></section>
 <div><input type="range" min="0" step=".001" aria-label="镜头进度"><output></output></div>
 <div><button>上一镜</button><button>播放</button><button>重播</button><button>下一镜</button>
 <select aria-label="速度"><option>1</option><option>0.5</option><option>0.25</option></select>×
 <label><input type="checkbox">连播</label></div>
 <div><select aria-label="机位"><option>斜角转播</option><option>门侧低角度</option><option>横向跟拍</option></select>
 <select aria-label="主题"><option>荧光绿</option><option>掌机灰绿</option><option>绿茵</option><option>琥珀</option></select></div>
 <details><summary>工作台</summary><div>
 <button>退一帧</button><button>进一帧</button><button>触球</button><button>结果</button>
 <select aria-label="分辨率"><option>240×135</option><option>160×90</option><option>320×180</option></select>
 <label><input type="checkbox">拖尾</label><label><input type="checkbox">扫描线</label>
 </div></details><footer></footer>`
  const canvas = d.querySelector('canvas')!
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('像素画布不可用')
  const buttons = d.querySelectorAll('button')
  const [speed, cam, palette, size] = d.querySelectorAll('select')
  const [seek, auto, trail, crt] = d.querySelectorAll('input')
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  auto.checked = goal === undefined && !reduced
  trail.checked = crt.checked = !reduced
  const controller = new AbortController()
  let playing = false,
    t = 0,
    last = 0,
    raf = 0
  let pixels = new Uint8Array(0),
    image: ImageData
  const chips = clips.map((c, i) => {
    const el = document.createElement('button')
    el.textContent = c.label + ' ' + c.caption
    el.onclick = () => select(i)
    d.querySelector('footer')!.append(el)
    return el
  })
  function draw() {
    const c = clips[index],
      w = parseInt(size.value)
    if (canvas.width !== w) {
      canvas.width = w
      canvas.height = (w * 9) / 16
      pixels = new Uint8Array(w * canvas.height)
      image = ctx!.createImageData(w, canvas.height)
    }
    renderPixels(pixels, w, c, t, cam.selectedIndex, trail.checked)
    const colors = palettes[palette.selectedIndex]
    for (let i = 0; i < pixels.length; i++) {
      const rgb = colors[pixels[i]],
        j = i * 4
      image.data[j] = rgb[0]
      image.data[j + 1] = rgb[1]
      image.data[j + 2] = rgb[2]
      image.data[j + 3] = 255
    }
    ctx!.putImageData(image, 0, 0)
    const hit = t >= c.leadInSec + c.flightSec
    const score = hit ? c.scoreAfter : c.scoreBefore
    d.querySelector('strong')!.textContent =
      record.homeName +
      ' ' +
      (c.complete ? score.home + ' : ' + score.away : 'vs') +
      ' ' +
      record.awayName +
      '　' +
      c.label +
      ' ' +
      c.caption
    d.querySelector('b')!.textContent = hit ? (c.isGoal ? 'GOAL !' : c.caption) : ''
    d.querySelector('section')!.classList.toggle('crt', crt.checked)
    d.querySelector('output')!.value = t.toFixed(2) + ' / ' + c.totalSec.toFixed(2) + 's'
    seek.value = String(t)
  }
  function select(i: number) {
    index = i
    t = last = 0
    seek.max = String(clips[i].totalSec)
    chips.forEach((el, j) => el.setAttribute('aria-pressed', String(j === i)))
    buttons[1].disabled = i === 0
    buttons[4].disabled = i === clips.length - 1
    draw()
  }
  function tick(now: number) {
    if (!d.open) return
    if (last) t += Math.min(0.1, (now - last) / 1000) * Number(speed.value)
    last = now
    if (t >= clips[index].totalSec) {
      if (auto.checked && index + 1 < clips.length) select(index + 1)
      else {
        t = clips[index].totalSec
        play(false)
      }
    }
    draw()
    if (playing) raf = requestAnimationFrame(tick)
  }
  function play(on: boolean) {
    cancelAnimationFrame(raf)
    playing = on
    last = 0
    buttons[2].textContent = on ? '暂停' : '播放'
    if (on) {
      if (t >= clips[index].totalSec) t = 0
      raf = requestAnimationFrame(tick)
    }
  }
  function jump(sec: number) {
    play(false)
    t = Math.max(0, Math.min(sec, clips[index].totalSec))
    draw()
  }
  const close = () => {
    if (controller.signal.aborted) return
    play(false)
    controller.abort()
    d.close()
    d.remove()
    onClose()
  }
  buttons[0].onclick = close
  buttons[1].onclick = () => select(index - 1)
  buttons[2].onclick = () => play(!playing)
  buttons[3].onclick = () => {
    select(index)
    play(true)
  }
  buttons[4].onclick = () => select(index + 1)
  buttons[5].onclick = () => jump(t - 1 / 30)
  buttons[6].onclick = () => jump(t + 1 / 30)
  buttons[7].onclick = () => jump(clips[index].leadInSec)
  buttons[8].onclick = () => jump(clips[index].leadInSec + clips[index].flightSec)
  seek.oninput = () => jump(Number(seek.value))
  d.onchange = draw
  d.onclose = close
  d.onkeydown = (e) => {
    if ((e.target as Element).matches('input,select')) return
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault()
      jump(t + (e.key === 'ArrowRight' ? 1 : -1) / 30)
    }
  }
  select(index)
  document.body.append(d)
  d.showModal()
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) play(false)
    },
    { signal: controller.signal },
  )
  play(!reduced)
  return close
}
