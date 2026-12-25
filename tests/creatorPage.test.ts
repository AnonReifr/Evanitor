import { describe, expect, it } from 'vitest'
import { creatorDocument, customOf, pageLink } from '@rules/creatorPage'

const plain = { about: '', css: '', image: '', opacity: 10, blur: 0, color: '', text: '', effect: '', since: '' }
const input = { id: 'u-1', name: 'Dev', avatarUrl: null, followers: 1200, following: false, custom: plain, about: '', bots: [], page: 1, pages: 1, action: 'https://janitorai.com/k' }

describe('page perso d’un créateur', () => {
  it('reconnaît un profil décoré, et laisse les autres à l’app', () => {
    expect(customOf({ about_me: 'I write bots.', style: {} })).toBeNull()
    expect(customOf({ about_me: '<p>Hi</p>' })).toBeNull()
    expect(customOf({ about_me: '<style>.pp-uc-title{color:red}</style>' })).not.toBeNull()
    expect(customOf({ style: { background_image: 'bg.webp' } })?.image).toBe('https://ella.janitorai.com/background-image/bg.webp')
    expect(customOf({ style: { background_image: 'https://i.example/x.png', background_opacity: 0 } })).toMatchObject({ image: 'https://i.example/x.png', opacity: 0 })
  })
  it('ne laisse ni un nom ni un style sortir de sa place', () => {
    const html = creatorDocument({ ...input, name: '<img src=x>"', custom: { ...plain, css: 'a{}</style><script>x()</script>', color: '"><script>x()</script>', image: "x') ;} </style><script>" } })
    expect(html).not.toMatch(/<script/i)
    expect(html).not.toContain('<img src=x>')
  })
  it('garde les classes que visent les créateurs, et tourne les pages', () => {
    const html = creatorDocument({ ...input, page: 2, pages: 9, bots: [{ id: 'b', title: 'Mira', avatarUrl: 'https://x/a.webp', tokens: 1500, chats: 10, description: 'Slow', tags: ['Female'], creator: '', creatorId: '', bioImages: null, online: true }] })
    for (const name of ['pp-page-background', 'pp-uc-background', 'pp-uc-title', 'pp-uc-about-me', 'pp-uc-follow-button', 'pp-tabs-button', 'pp-cc-wrapper', 'pp-cc-name', 'pp-cc-avatar', 'pp-cc-tags-item', 'pp-pg-page-button-active']) expect(html).toContain(name)
    expect(html).toContain(`href="${pageLink('https://janitorai.com/k/page/3')}"`)
    expect(html).toContain(`href="${pageLink('https://janitorai.com/characters/b')}"`)
  })
})
