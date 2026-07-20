import { describe, expect, it } from 'vitest'
import { orderSyntaxNames, syntaxMenuNames } from '../src/shared/syntax/syntaxMenu'

describe('orderSyntaxNames', () => {
  it('puts ordered names first, the rest alphabetically', () => {
    expect(orderSyntaxNames(['Ruby', 'C', 'Python', 'Go'], ['Python', 'Go'])).toEqual([
      'Python',
      'Go',
      'C',
      'Ruby',
    ])
  })

  it('sorts everything alphabetically when no order is given', () => {
    expect(orderSyntaxNames(['Ruby', 'C', 'Go'], [])).toEqual(['C', 'Go', 'Ruby'])
  })

  it('skips ordered names that no longer exist', () => {
    expect(orderSyntaxNames(['C', 'Go'], ['Deleted', 'Go'])).toEqual(['Go', 'C'])
  })
})

describe('syntaxMenuNames', () => {
  it('drops hidden names', () => {
    expect(syntaxMenuNames(['C', 'Go', 'Ruby'], ['Go'], [])).toEqual(['C', 'Ruby'])
  })

  it('keeps the active syntax visible even when hidden', () => {
    expect(syntaxMenuNames(['C', 'Go', 'Ruby'], ['Go', 'Ruby'], [], 'Go')).toEqual(['C', 'Go'])
  })

  it('applies hiding then the custom order', () => {
    expect(syntaxMenuNames(['C', 'Go', 'Ruby', 'Python'], ['Ruby'], ['Python', 'Go'])).toEqual([
      'Python',
      'Go',
      'C',
    ])
  })
})
