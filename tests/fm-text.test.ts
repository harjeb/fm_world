import { describe, expect, it } from 'vitest'
import { fmRich, kw } from '../src/ui/fm-text.ts'

describe('FM 风格关键字着色', () => {
  it('按类别给人名、战术、位置和数字着色，且保持原文可读', () => {
    const html = fmRich('限制张三在禁区内接球，4-4-2 高位逼抢下 60 分钟后检查体能。', { people: ['张三'], tactics: ['4-4-2'] })
    expect(html).toContain('<em class="kw kw-person">张三</em>')
    expect(html).toContain('<em class="kw kw-zone">禁区</em>')
    expect(html).toContain('<em class="kw kw-tactic">4-4-2</em>')
    expect(html).toContain('<em class="kw kw-tactic">高位逼抢</em>')
    expect(html).toContain('<em class="kw kw-num">60 分钟</em>')
    expect(html.replace(/<[^>]+>/g, '')).toBe('限制张三在禁区内接球，4-4-2 高位逼抢下 60 分钟后检查体能。')
  })

  it('先转义再着色，不把原文当 HTML，也不拆开实体', () => {
    const html = fmRich(`<b>x</b> O'Neil 2 球`, { people: [`O'Neil`] })
    expect(html).not.toContain('<b>')
    expect(html).toContain('&lt;b&gt;')
    expect(html).toContain('<em class="kw kw-person">O&#39;Neil</em>')
    expect(html).toContain('<em class="kw kw-num">2 球</em>')
    expect(kw('<i>', 'person')).toBe('<em class="kw kw-person">&lt;i&gt;</em>')
  })
})
