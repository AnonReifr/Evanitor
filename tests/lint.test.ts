import { describe, expect, it } from 'vitest'
import { lintAges } from '@rules/lint'

describe('contrôle des âges', () => {
  it.each(['She is 17 years old', 'a 16-year-old girl', 'Age: 15', 'aged 12', 'seventeen years old', 'when she turned 14', 'Age: 9, tall', 'a 17yo girl', 'underage'])(
    'bloque « %s »', (text) => expect(lintAges(text)).not.toEqual([]))
  it.each(['Age: 18', 'She is 21 years old', 'a 300-year-old vampire', 'aged 25', 'All characters are 18+', 'message 12', 'they met 5 years ago', 'she manages 3 people'])(
    'accepte « %s »', (text) => expect(lintAges(text)).toEqual([]))
  it('laisse le style libre', () => {
    expect(lintAges('I push you against the wall. {{user}} nods. {{char}} no quotes, *one asterisk, her high school friends')).toEqual([])
  })
})
