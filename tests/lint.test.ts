import { describe, expect, it } from 'vitest'
import { hasErrors, lintAges, lintFirstMessage } from '@rules/lint'

const good = `*Roxane leans on the doorframe, arms crossed, refusing to look at {{user}}.*

"You ate my yogurt. Again."

*She steps closer and pokes {{user}} in the chest.* "Say something."`
const codes = (text: string): string[] => lintFirstMessage(text).filter((i) => i.level === 'error').map((i) => i.code)

describe('linter de first messages', () => {
  it('accepte un message correct', () => {
    expect(lintFirstMessage(good)).toEqual([])
  })
  it.each(['{{char}}', '{{sub}}', '{{obj}}', '{{poss}}', '{{ user }}', '{{User}}', '{{random:a,b}}'])('refuse la macro %s', (macro) => {
    expect(codes(good + ` *${macro} waits.*`)).toContain('macro')
  })
  it('refuse les macros mal fermées', () => {
    expect(codes(good + ' *She sees {user}.*')).toContain('macro')
  })
  it.each([
    '*{{user}} nods slowly.*', '*{{user}} quietly walked away.*', '*{{user}} is sitting on the couch.*',
    '*{{user}} just laughs.*', "*{{user}}'s voice trembles.*", '*She waits. {{user}} opens the door.*'
  ])('refuse une action de {{user}} : %s', (text) => {
    expect(codes(good + '\n' + text)).toContain('user-acts')
  })
  it.each(['{{user}}: "Hello."', '"Sorry," {{user}} says.', '**{{user}}**: fine'])('refuse {{user}} qui parle : %s', (text) => {
    expect(codes(good + '\n' + text)).toContain('user-speaks')
  })
  it('laisse le personnage agir sur {{user}} et parler de {{user}}', () => {
    expect(codes('*She grabs {{user}} and smiles.* "Everyone knows {{user}} walks like a duck."')).toEqual([])
  })
  it('exige de la narration', () => {
    expect(codes('"Hello there."')).toContain('no-narration')
    expect(codes('**Bold** "Hello."')).toContain('no-narration')
    expect(codes('   ')).toEqual(['empty'])
  })
  it('signale la 1re et la 2e personne sans bloquer', () => {
    const issues = lintFirstMessage('*I push you against the wall.* "Hey."')
    expect(hasErrors(issues)).toBe(false)
    expect(issues.filter((i) => i.code === 'person')).toHaveLength(2)
  })
})

describe('contrôle des âges', () => {
  it.each(['She is 17 years old', 'a 16-year-old girl', 'Age: 15', 'aged 12', 'seventeen years old', 'when she turned 14', 'Age: 9, tall', 'a 17yo girl', 'underage'])(
    'bloque « %s »', (text) => expect(hasErrors(lintAges(text))).toBe(true))
  it.each(['Age: 18', 'She is 21 years old', 'a 300-year-old vampire', 'aged 25', 'All characters are 18+', 'message 12', 'they met 5 years ago', 'she manages 3 people'])(
    'accepte « %s »', (text) => expect(hasErrors(lintAges(text))).toBe(false))
  it('prévient sur le contexte scolaire', () => {
    expect(lintAges('her high school friends')[0]?.level).toBe('warning')
  })
})
