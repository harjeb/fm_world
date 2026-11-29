// Run from repo root; FM_CHROME can point to any Chromium-compatible binary.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { createServer } from 'vite'

const vite = await createServer({ server: { host: '127.0.0.1', port: 0 }, logLevel: 'error' })
await vite.listen()
const dir = await mkdtemp(join(tmpdir(), 'penalty-smoke-'))
const chrome = spawn(
  process.env.FM_CHROME || 'chromium',
  [
    '--headless=new',
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--remote-debugging-pipe',
    `--user-data-dir=${dir}`,
    'about:blank',
  ],
  { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] },
)
const closed = once(chrome, 'close').catch(() => {})
const pending = new Map(),
  errors = []
let serial = 0,
  buffer = '',
  sessionId
chrome.stdio[4].setEncoding('utf8').on('data', (chunk) => {
  buffer += chunk
  let end
  while ((end = buffer.indexOf('\0')) >= 0) {
    const m = JSON.parse(buffer.slice(0, end))
    buffer = buffer.slice(end + 1)
    pending.get(m.id)?.(m)
    if (m.method === 'Runtime.exceptionThrown')
      errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text)
  }
})
function send(method, params = {}, session = sessionId) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    const timer = setTimeout(() => {
      pending.delete(id)
      reject(Error(`Timed out: ${method}`))
    }, 20000)
    pending.set(id, (m) => {
      clearTimeout(timer)
      pending.delete(id)
      m.error ? reject(Error(m.error.message)) : resolve(m.result)
    })
    chrome.stdio[3].write(JSON.stringify({ id, method, params, sessionId: session }) + '\0')
  })
}
async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text)
  return r.result.value
}
async function wait(expr) {
  for (let i = 0; i < 100; i++) {
    if (await evaluate(expr)) return
    await sleep(100)
  }
  throw Error(`Not ready: ${expr}`)
}
async function click(selector) {
  const expr = `document.querySelector(${JSON.stringify(selector)})`
  await wait(expr + ' !== null')
  await evaluate(expr + '.click()')
}
try {
  const { targetInfos } = await send('Target.getTargets')
  ;({ sessionId } = await send('Target.attachToTarget', {
    targetId: targetInfos.find((t) => t.type === 'page').targetId,
    flatten: true,
  }))
  await send('Runtime.enable')
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true })
  await send('Emulation.setTouchEmulationEnabled', { enabled: true })
  await send('Page.navigate', { url: vite.resolvedUrls.local[0] })
  await wait('!!document.querySelector(\'[data-action="boot-offline"]\')')
  await evaluate(`(async () => {
    const { createWorldGame } = await import('/src/game/world.ts')
    const { saveGame } = await import('/src/game/state.ts')
    const game = createWorldGame(9124)
    game.season.index = 3
    game.world.seasonIndex = 3
    if (!saveGame(game)) throw new Error('Cannot seed S3 local save')
  })()`)
  await click('[data-action="boot-offline"]')
  await click('[data-nav="challenge"]')
  await click('[data-action="penalty-training"]')
  await wait('!!document.querySelector(".penalty-lab canvas")')
  // Verify mobile frame scroll-lock: page & dialog must not scroll or drag when swiping on the 3D pitch!
  assert.equal(await evaluate('document.documentElement.classList.contains("pk-modal-lock")'), true)
  assert.equal(await evaluate('getComputedStyle(document.querySelector(".penalty-lab")).overflow'), 'hidden')
  const { sx, sy } = await evaluate(
    '(()=>{const r=document.querySelector(".penalty-lab .ground").getBoundingClientRect();return {sx:r.x+r.width/2,sy:r.y+r.height/2}})()',
  )
  for (const [type, points] of [
    ['touchStart', [{ x: sx, y: sy }]],
    ['touchMove', [{ x: sx - 45, y: sy + 55 }]],
    ['touchEnd', []],
  ])
    await send('Input.dispatchTouchEvent', { type, touchPoints: points })
  assert.deepEqual(
    await evaluate('({ winY: window.scrollY, dlgY: document.querySelector(".penalty-lab").scrollTop })'),
    { winY: 0, dlgY: 0 },
  )
  for (const mode of ['player', 'keeper', 'ball', 'play']) {
    await evaluate(
      `(()=>{const s=document.querySelector('.penalty-lab .inspect');s.value='${mode}';s.dispatchEvent(new Event('change'))})()`,
    )
    assert.equal(await evaluate('document.querySelector(".go").hidden'), mode !== 'play')
    if (process.env.FM_ART_PREVIEWS) {
      await evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))')
      const clip = await evaluate(
        '(()=>{const r=document.querySelector(".ground").getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,scale:1}})()',
      )
      const { data } = await send('Page.captureScreenshot', { clip })
      await mkdir(process.env.FM_ART_PREVIEWS, { recursive: true })
      await writeFile(join(process.env.FM_ART_PREVIEWS, mode + '.png'), Buffer.from(data, 'base64'))
    }
  }
  await click('.penalty-lab .go')
  await sleep(320)
  await click('.penalty-lab .go')
  await wait('document.querySelector(".go").textContent === "再练一球"')
  assert.match(await evaluate('document.querySelector(".penalty-lab .call").textContent'), /力度/)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .trail-toggle").hidden'), false)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .show-trail").checked'), false)
  await click('.penalty-lab .show-trail')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .show-trail").checked'), true)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .replay").hidden'), false)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .cam-presets").hidden'), false)
  await click('.penalty-lab [data-preset="behind_goal"]')
  await click('.penalty-lab .replay')
  await sleep(180)
  assert.equal(await evaluate('document.querySelector(\'.penalty-lab .role option[value="keep"]\')'), null)
  await evaluate(`(() => {
    for (const [cls, val] of [['.env-wind-dir', 'E'], ['.env-wind-speed', '16'], ['.env-weather', 'rain'], ['.env-surface', 'snow']]) {
      const el = document.querySelector('.penalty-lab ' + cls);
      el.value = val;
      el.dispatchEvent(new Event('change'));
    }
  })()`)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .pk-env-wind").textContent'), '东风 16m/s')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .pk-env-detail").textContent'), '倾盆暴雨 · 积雪球场')
  await evaluate(
    'const role=document.querySelector(".penalty-lab .role");role.value="open";role.dispatchEvent(new Event("change"))',
  )
  await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
  // Verify aiming reticle can move outside the goalframe for wind compensation
  const sightBefore = await evaluate('document.querySelector(".penalty-lab .pk-sight").getBoundingClientRect().left')
  await evaluate(`(() => {
    const dlg = document.querySelector('.penalty-lab');
    for (let i = 0; i < 20; i++) dlg.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
  })()`)
  await evaluate('new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))')
  const sightAfter = await evaluate('document.querySelector(".penalty-lab .pk-sight").getBoundingClientRect().left')
  assert.ok(sightAfter > sightBefore + 30, `Expected reticle to move outside goalframe, moved ${sightAfter - sightBefore}px`)
  await click('.penalty-lab .go')
  await sleep(320)
  await click('.penalty-lab .go')
  await wait('document.querySelector(".go").textContent === "再练一球"')
  assert.match(await evaluate('document.querySelector(".penalty-lab .call").textContent'), /力度/)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .trail-toggle").hidden'), false)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .show-trail").checked'), false)
  await click('.penalty-lab .show-trail')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .show-trail").checked'), true)
  await click('.penalty-lab .leave')
  await wait('!document.querySelector(".penalty-lab")')
  assert.equal(await evaluate('document.documentElement.classList.contains("pk-modal-lock")'), false)
  // The Free Kick Lab may be closed in the current season.
  if (await evaluate(`!!document.querySelector('[data-action="freekick-training"]')`)) {
    // Verify Free Kick Lab mobile frame scroll-lock as well
    await click('[data-action="freekick-training"]')
    await wait('!!document.querySelector(".freekick-lab canvas")')
    assert.equal(await evaluate('document.documentElement.classList.contains("pk-modal-lock")'), true)
    assert.equal(await evaluate('getComputedStyle(document.querySelector(".freekick-lab")).overflow'), 'hidden')
    const { fkX, fkY } = await evaluate(
      '(()=>{const r=document.querySelector(".freekick-lab .ground").getBoundingClientRect();return {fkX:r.x+r.width/2,fkY:r.y+r.height/2}})()',
    )
    for (const [type, points] of [
      ['touchStart', [{ x: fkX, y: fkY }]],
      ['touchMove', [{ x: fkX + 50, y: fkY - 60 }]],
      ['touchEnd', []],
    ])
      await send('Input.dispatchTouchEvent', { type, touchPoints: points })
    assert.deepEqual(
      await evaluate('({ winY: window.scrollY, dlgY: document.querySelector(".freekick-lab").scrollTop })'),
      { winY: 0, dlgY: 0 },
    )
    await click('.freekick-lab .leave')
    await wait('!document.querySelector(".penalty-lab")')
    assert.equal(await evaluate('document.documentElement.classList.contains("pk-modal-lock")'), false)
  }
  await click('[data-action="penalty-training"]')
  await wait('!!document.querySelector(".penalty-lab canvas")')
  // Verify enlarged desktop layout dimensions (1440x900 PC viewport)
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
  await sleep(120)
  const pcRect = await evaluate(
    '(()=>{const d=document.querySelector(".penalty-lab").getBoundingClientRect(),g=document.querySelector(".penalty-lab .ground").getBoundingClientRect();return {dw:d.width,gh:g.height}})()',
  )
  assert.ok(pcRect.dw >= 1150, `Expected PC dialog width >= 1150px, got ${pcRect.dw}`)
  assert.ok(pcRect.gh >= 460, `Expected PC 3D pitch height >= 460px, got ${pcRect.gh}`)
  await click('.penalty-lab .leave')
  await wait('!document.querySelector(".penalty-lab")')
  // Verify Season Events Hub: concise UI, 1-book reward, 3-stage limit badge, and direct next-stage button
  await click('[data-nav="events"]')
  await wait('!!document.querySelector("#event-striker-select")')
  const eventsText = await evaluate('document.body.innerText')
  assert.ok(eventsText.includes('彩书 ×1'), 'Expected single rainbow book reward')
  assert.ok(!eventsText.includes('仅点球'), 'Should not display 仅点球 hint')
  assert.ok(!eventsText.includes('无门将空门大目标'), 'Should not display 无门将空门大目标 hint')
  await click('[data-action="event-start-stage"][data-stage="1"]')
  await wait('!!document.querySelector(".penalty-lab canvas") && !document.querySelector(".penalty-lab .go").hidden')
  assert.equal(await evaluate('!!document.querySelector(".penalty-lab select.keeper")'), false)
  assert.equal(await evaluate('document.querySelector(".penalty-lab .event-keeper").textContent'), '本关无门将')
  await evaluate(`(async () => {
    const { game } = await import('/src/ui/state.ts')
    const { playerPenaltyAbility } = await import('/src/ui/penalty/training.ts')
    const { band } = await import('/src/game/penalty/practice.ts')
    const { currentSeasonEnvironment } = await import('/src/game/events/season-events.ts')
    const strikers = game.roster.filter(p => !p.positions.GK)
    const taker = strikers[Number(document.querySelector('.penalty-lab .striker').value)]
    const power = band('push', playerPenaltyAbility(taker), currentSeasonEnvironment(game))
    const go = document.querySelector('.penalty-lab .go')
    const now = performance.now()
    try {
      performance.now = () => now
      go.click()
      performance.now = () => now + 500 * power.cycle * power.center
      go.click()
    } finally { delete performance.now }
  })()`)
  await wait('!document.querySelector(".penalty-lab .next-stage").hidden')
  assert.match(await evaluate('document.querySelector(".penalty-lab .next-stage").textContent'), /下一关（第 2 关）/)
  await click('.penalty-lab .next-stage')
  await wait('document.querySelector("#penalty-title").textContent.includes("第 2 关")')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .event-keeper").textContent'), '活动专用门将')
  assert.equal(await evaluate('!!document.querySelector(".penalty-lab select.keeper")'), false)
  assert.deepEqual(await evaluate(`import('/src/ui/state.ts').then(({ game }) => [
    game.seasonEvents.penalty.cleared, game.seasonEvents.dailyAttempts.used
  ])`), [1, 2])
  await click('.penalty-lab .leave')
  await wait('!document.querySelector(".penalty-lab")')

  // A slow or failed save must not unlock Next, and retry must not replay the shot.
  await evaluate(`(async () => {
    const { game } = await import('/src/ui/state.ts')
    const { openPenaltyTraining } = await import('/src/ui/penalty/training.ts')
    const { currentSeasonEnvironment } = await import('/src/game/events/season-events.ts')
    const strikers = game.roster.filter(p => !p.positions.GK)
    const probe = globalThis.penaltyProbe = { clears: 0, starts: 0, nextPlayerId: '' }
    const ctx = {
      stage: 3, totalStages: 9, title: '第 3 关', eyebrow: '测试',
      env: currentSeasonEnvironment(game), prompt: '射门', role: 'kick',
      initialPlayerId: strikers[0].id, maxStagesPerPlayer: 3,
      playerStages: { [strikers[0].id]: [1, 2, 3] },
      onAttempt: () => ({ finished: true, passed: true, message: '过关！' }),
      onClear: () => {
        probe.clears++
        return new Promise((resolve, reject) => { probe.confirm = resolve; probe.fail = () => reject(Error('测试存档失败')) })
      },
      nextStageIssue: (id) => id && id !== strikers[0].id ? undefined : '需换球员',
      onNextStage: async (id) => {
        probe.starts++
        probe.nextPlayerId = id
        return { ...ctx, stage: 4, title: '第 4 关', initialPlayerId: id }
      },
    }
    await openPenaltyTraining(game.roster, { name: '活动测试', color: '#27a86b' }, ctx)
  })()`)
  await click('.penalty-lab .go')
  await click('.penalty-lab .go')
  await wait('penaltyProbe.clears === 1')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .next-stage").hidden'), true)
  await evaluate('penaltyProbe.fail()')
  await wait('document.querySelector(".penalty-lab .go").textContent === "重试保存通关"')
  assert.equal(await evaluate('document.querySelector(".penalty-lab .next-stage").hidden'), true)
  await click('.penalty-lab .go')
  await wait('penaltyProbe.clears === 2')
  await evaluate('penaltyProbe.confirm()')
  await wait('!document.querySelector(".penalty-lab .next-stage").hidden')
  assert.notEqual(await evaluate('document.querySelector(".penalty-lab .striker").value'), '0')
  await click('.penalty-lab .next-stage')
  await wait('document.querySelector("#penalty-title").textContent.includes("第 4 关")')
  assert.equal(await evaluate('penaltyProbe.starts'), 1)
  await click('.penalty-lab .leave')
  await wait('!document.querySelector(".penalty-lab")')
  await click('[data-nav="challenge"]')
  await wait('!!document.querySelector("[data-action=\\"penalty-training\\"]")')
  await evaluate(
    `const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type==='webgl2'?null:get.call(this,type,...args)}`,
  )
  await click('[data-action="penalty-training"]')
  await wait('document.querySelector(".penalty-lab .call")?.textContent.includes("WebGL 2")')
  await click('.penalty-lab .leave')
  await wait('!document.querySelector(".penalty-lab")')
  await click('[data-nav="events"]')
  await click('[data-action="event-start-stage"][data-stage="2"]')
  await wait('document.querySelector(".penalty-lab .call")?.textContent.includes("WebGL 2")')
  assert.equal(await evaluate("import('/src/ui/state.ts').then(({ game }) => game.seasonEvents.dailyAttempts.used)"), 2)
  await click('.penalty-lab .leave')
  assert.deepEqual(errors, [])
  console.log('PASS: practice, fixed event keeper, next stage, save retry, and WebGL fallback')
} finally {
  chrome.kill('SIGKILL')
  await closed
  await vite.close()
  await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 })
}
