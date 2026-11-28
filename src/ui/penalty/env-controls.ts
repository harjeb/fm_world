import {
  buildCustomEnvironment,
  ENVIRONMENT_PRESETS,
  SURFACE_LABELS,
  WEATHER_LABELS,
  WIND_DIRECTIONS,
  WIND_SPEED_OPTIONS,
  type PitchEnvironment,
  type SurfaceId,
  type WeatherId,
  type WindCompass,
} from '../../game/penalty/environment.ts'

export const ENV_SELECT_HTML = `
  <label><span>风向</span><select class="env-wind-dir"></select></label>
  <label><span>风力</span><select class="env-wind-speed"></select></label>
  <label><span>天气</span><select class="env-weather"></select></label>
  <label><span>场地</span><select class="env-surface"></select></label>`

function setOptions(select: HTMLSelectElement, rows: readonly [string, string][]) {
  select.replaceChildren(...rows.map(([value, label]) => new Option(label, value)))
}

/** Binds 4 independent environment selectors (wind direction, wind speed, weather, turf surface). */
export function bindEnvControls(
  root: HTMLElement,
  onChange: () => void,
  signal: AbortSignal,
  lockedEnv?: PitchEnvironment,
) {
  const windDirSel = root.querySelector<HTMLSelectElement>('.env-wind-dir')!
  const windSpeedSel = root.querySelector<HTMLSelectElement>('.env-wind-speed')!
  const weatherSel = root.querySelector<HTMLSelectElement>('.env-weather')!
  const surfaceSel = root.querySelector<HTMLSelectElement>('.env-surface')!

  setOptions(
    windDirSel,
    (Object.keys(WIND_DIRECTIONS) as WindCompass[]).map((k) => [
      k,
      `${WIND_DIRECTIONS[k].label}（${WIND_DIRECTIONS[k].hint}）`,
    ]),
  )
  const speedRows: [string, string][] = WIND_SPEED_OPTIONS.map((o) => [
    String(o.speed),
    `${o.speed} m/s（${o.tier}）`,
  ])
  if (lockedEnv && !WIND_SPEED_OPTIONS.some((o) => o.speed === lockedEnv.windSpeed)) {
    speedRows.push([String(lockedEnv.windSpeed), `${lockedEnv.windSpeed} m/s`])
  }
  setOptions(windSpeedSel, speedRows)
  setOptions(
    weatherSel,
    (Object.keys(WEATHER_LABELS) as WeatherId[]).map((k) => [k, WEATHER_LABELS[k]]),
  )
  setOptions(
    surfaceSel,
    (Object.keys(SURFACE_LABELS) as SurfaceId[]).map((k) => [k, SURFACE_LABELS[k]]),
  )

  const initial = lockedEnv ?? ENVIRONMENT_PRESETS.standard
  windDirSel.value = initial.windDir
  windSpeedSel.value = String(initial.windSpeed)
  weatherSel.value = initial.weather
  surfaceSel.value = initial.surface

  const allSelects = [windDirSel, windSpeedSel, weatherSel, surfaceSel]
  for (const sel of allSelects) {
    if (lockedEnv) sel.disabled = true
    sel.addEventListener('change', onChange, { signal })
  }

  return {
    read(): PitchEnvironment {
      if (lockedEnv) return lockedEnv
      return buildCustomEnvironment({
        windDir: windDirSel.value as WindCompass,
        windSpeed: Number(windSpeedSel.value),
        weather: weatherSel.value as WeatherId,
        surface: surfaceSel.value as SurfaceId,
      })
    },
  }
}
