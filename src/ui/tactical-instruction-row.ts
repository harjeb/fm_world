import { getInstructionField, type InstructionFieldDef, type TacticalInstructionsV2 } from '../game/pes/tactics.ts'
import { esc } from './format.ts'
import { tipAttrs } from './tooltip.ts'

export function renderTacticalInstructionRow(active: TacticalInstructionsV2, field: InstructionFieldDef, disabled: boolean, action: string): string {
  const current = getInstructionField(active, field.id)
  return `<div class="tactic-row">
    <span class="tactic-label has-tip" ${tipAttrs(field.label, field.desc)}>${esc(field.label)}</span>
    <div class="seg stretch" role="group" aria-label="${esc(field.label)}">${field.options.map(opt => `<button type="button" class="${current === opt.value ? 'active' : ''}" aria-pressed="${current === opt.value}" data-action="${esc(action)}" data-field="${field.id}" data-value="${esc(opt.value)}" ${disabled ? 'disabled' : ''}>${esc(opt.label)}</button>`).join('')}</div>
  </div>`
}
