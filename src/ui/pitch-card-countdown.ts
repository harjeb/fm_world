export const AUTO_REVEAL_SECONDS = 3

// The board may be morphed during a server poll. Track the turn, not a DOM node.
export function createRevealTimer(
  current: () => HTMLButtonElement | null,
  paused: () => boolean,
) {
  let timer: ReturnType<typeof setInterval> | undefined
  let turn: string | undefined
  let seconds = AUTO_REVEAL_SECONDS

  function stop() {
    clearInterval(timer)
    timer = undefined
    turn = undefined
  }

  function sync(tick = false) {
    const button = current()
    const key = button?.dataset.autoReveal
    if (!button || !key) return stop()
    if (turn !== key) {
      stop()
      turn = key
      seconds = AUTO_REVEAL_SECONDS
      timer = setInterval(() => sync(true), 1000)
    } else if (tick && seconds > 0) {
      if (paused()) seconds = AUTO_REVEAL_SECONDS
      else if (--seconds === 0) {
        clearInterval(timer)
        timer = undefined
        button.click()
        return
      }
    }
    const counter = button.querySelector('[data-countdown]')
    if (counter) counter.textContent = seconds > 0 ? ` · ${seconds}s` : ''
  }

  return { sync, stop }
}
