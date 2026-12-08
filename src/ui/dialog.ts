import { esc } from './format.ts'
import { icon } from './icons.ts'

export type ConfirmDialogOptions = {
  kicker?: string
  title: string
  message: string
  confirmText?: string
  confirmTone?: 'primary' | 'danger' | ''
  cancelText?: string
}

export type PromptDialogOptions = ConfirmDialogOptions & {
  defaultValue?: string
  placeholder?: string
  maxLength?: number
}

type ActiveDialog =
  | {
      id: number
      kind: 'confirm'
      options: ConfirmDialogOptions
      resolve: (confirmed: boolean) => void
    }
  | {
      id: number
      kind: 'prompt'
      options: PromptDialogOptions
      value: string
      resolve: (value: string | null) => void
    }

let nextDialogId = 1
let activeDialog: ActiveDialog | null = null
let onDialogChange: () => void = () => {}

export function setDialogRender(handler: () => void): void {
  onDialogChange = handler
}

export function isDialogOpen(): boolean {
  return activeDialog !== null
}

export function updateDialogInput(value: string): void {
  if (activeDialog?.kind === 'prompt') {
    activeDialog.value = value
  }
}

function dismissPendingDialog(): void {
  const prev = activeDialog
  if (!prev) return
  activeDialog = null
  if (prev.kind === 'confirm') prev.resolve(false)
  else prev.resolve(null)
}

function focusDialogSoon(): void {
  if (typeof document === 'undefined' || typeof requestAnimationFrame !== 'function') return
  requestAnimationFrame(() => {
    const input = document.querySelector<HTMLInputElement>('[data-dialog-input]')
    if (input) {
      input.focus()
      input.setSelectionRange?.(input.value.length, input.value.length)
      return
    }
    document.querySelector<HTMLButtonElement>('[data-action="dialog-confirm"]')?.focus()
  })
}

export function confirmModal(options: ConfirmDialogOptions): Promise<boolean> {
  dismissPendingDialog()
  return new Promise<boolean>((resolve) => {
    activeDialog = { id: nextDialogId++, kind: 'confirm', options, resolve }
    onDialogChange()
    focusDialogSoon()
  })
}

export function promptModal(options: PromptDialogOptions): Promise<string | null> {
  dismissPendingDialog()
  return new Promise<string | null>((resolve) => {
    activeDialog = {
      id: nextDialogId++,
      kind: 'prompt',
      options,
      value: options.defaultValue ?? '',
      resolve,
    }
    onDialogChange()
    focusDialogSoon()
  })
}

export function confirmCurrentDialog(inputValue?: string): void {
  const current = activeDialog
  if (!current) return
  activeDialog = null
  onDialogChange()
  if (current.kind === 'confirm') {
    current.resolve(true)
  } else {
    current.resolve(inputValue ?? current.value)
  }
}

export function cancelCurrentDialog(): void {
  const current = activeDialog
  if (!current) return
  activeDialog = null
  onDialogChange()
  if (current.kind === 'confirm') {
    current.resolve(false)
  } else {
    current.resolve(null)
  }
}

export function renderDialogModal(): string {
  const current = activeDialog
  if (!current) return ''
  const { options } = current
  const toneClass = options.confirmTone === 'danger' ? 'danger' : 'primary'
  const inputHtml = current.kind === 'prompt'
    ? `<div class="dialog-field">
        <input
          id="app-dialog-input"
          class="dialog-input"
          type="text"
          value="${esc(current.value)}"
          data-dialog-input
          ${current.options.placeholder ? `placeholder="${esc(current.options.placeholder)}"` : ''}
          ${typeof current.options.maxLength === 'number' && current.options.maxLength > 0 ? `maxlength="${current.options.maxLength}"` : ''}
          autocomplete="off"
        >
      </div>`
    : ''
  return `<div class="overlay dialog-overlay" data-action="dialog-cancel" data-key="app-dialog-${current.id}">
    <div class="modal dialog-modal" data-stop="true" role="dialog" aria-modal="true" aria-labelledby="app-dialog-title">
      <button type="button" class="modal-close" data-action="dialog-cancel" aria-label="关闭">${icon('close', 16)}</button>
      ${options.kicker ? `<div class="kicker">${esc(options.kicker)}</div>` : ''}
      <h1 id="app-dialog-title">${esc(options.title)}</h1>
      <p class="dialog-message">${esc(options.message)}</p>
      <form data-dialog-form>
        ${inputHtml}
        <div class="auto-modal-foot">
          <div class="auto-modal-actions">
            <button type="button" class="btn ghost" data-action="dialog-cancel">${esc(options.cancelText ?? '取消')}</button>
            <button type="button" class="btn ${toneClass}" data-action="dialog-confirm">${esc(options.confirmText ?? '确定')}</button>
          </div>
        </div>
      </form>
    </div>
  </div>`
}
