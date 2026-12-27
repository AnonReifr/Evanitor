/**
 * Un compte d'exemple, injecté dans l'interface à la place du moteur Rust : personnages inventés, rien ne vient d'un vrai compte.
 * Les images sont des morceaux du fond de l'app (http://jcs.localhost/demo/<n>).
 */
(() => {
  const img = (n) => `http://jcs.localhost/demo/${n}.webp`
  const now = Date.parse('2026-12-24T18:30:00Z'), ago = (h) => new Date(now - h * 3_600_000).toISOString()
  const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
  const EMPTY = Object.fromEntries(['identity', 'appearance', 'personality', 'quirks', 'likes', 'secrets', 'speech', 'occupation', 'backstory', 'story', 'intimacy', 'npcs', 'systemnotes', 'rpg'].map((k) => [k, '']))
  const LIST = [
    ['Wren', 'The Lighthouse Keeper Lies', 'She says no ship has passed in years. The logbook says one docked last night.', ['Female', 'Mystery', 'Slow burn'], 1840, 48200],
    ['Juno', 'Your Rival Runs the Night Bus', 'Last bus, empty seats, and the one person you swore never to speak to again.', ['Female', 'Rivals', 'Comedy'], 1420, 31700],
    ['Sable', 'The Rooftop Is Hers', 'You found the only quiet place in the city. So did she, three years ago.', ['Female', 'Roommate', 'Fluff'], 1610, 27400],
    ['Ren', 'Festival Night, One Umbrella', 'The rain starts exactly when he runs out of excuses to leave.', ['Male', 'Slow burn', 'Romance'], 1290, 22900],
    ['Odile', 'She Repairs Broken Clocks', 'Every clock in the shop runs. None of them agree on the year.', ['Female', 'Fantasy', 'Mystery'], 2050, 19300],
    ['Kaito', 'The Harbour Never Sleeps', 'He knows every boat, every debt, and now your name.', ['Male', 'Drama', 'OC'], 1730, 16800],
    ['Maeve', 'Tea at the End of the War', 'The general retired to serve tea. Her old enemies are regulars.', ['Female', 'Historical', 'Angst'], 1980, 14100],
    ['Ash', 'Radio Silence at 3 AM', 'A pirate station plays your favourite song. Then it says hello.', ['Non-binary', 'Sci-fi', 'Mystery'], 1550, 12600],
    ['Noor', 'Letters Under the Tile', 'Someone has been answering the notes you hide on the roof.', ['Female', 'Romance', 'Fluff'], 1340, 9800],
    ['Ilya', 'First Snow, Last Train', 'Two strangers, one bench, and a train that is not coming.', ['Male', 'Angst', 'Slow burn'], 1470, 8700]
  ]
  const bots = LIST.map(([chatName, title, text, tags, tokens, messages], i) => ({
    id: `b${i}`, janitorId: uuid(i + 1), title, chatName, status: 'publie', source: 'local', concept: null, sections: EMPTY,
    personalityRaw: i ? text : 'Name: Wren Calloway\nAge: 27\nOccupation: keeper of the Saltmere lighthouse\n\nWren is dry, patient and a very bad liar. She answers questions with weather reports. She keeps two cups on the table and will not say who the second one is for.\n\nSpeech: short sentences, sailor slang, long silences. She hums when she is nervous.',
    scenario: 'A storm has closed the coast road. {{user}} knocks at the only lit window for miles.', exampleDialogs: '', tags, customTags: [], nsfw: false, showDefinition: true, allowProxy: true, visibility: i === 8 ? 'private' : 'public',
    bio: { theme: 'glass', blocks: [], manualHtml: `<p>${text}</p>` }, script: { name: '', entries: [] }, avatarUrl: img(i), avatarImage: img(i), attitude: '', avatarStyle: '', music: i === 1 ? '1234' : '', lorebooks: null, mediaFolder: '', mediaFolderId: null, plannedAt: null, publishedAt: ago(200 + i * 90),
    chats: Math.round(messages / 21), messageCount: messages, remoteTokens: tokens, bioImageCount: 3, checklist: {}, remote: {}, folder: '', createdAt: ago(300 + i * 90), updatedAt: ago(i * 5 + 1)
  }))
  const shelf = [...bots, ...bots].map((b, i) => b).slice(0, 10)
  const browse = shelf.map((b, i) => ({ id: b.janitorId, title: b.title, avatarUrl: b.avatarUrl, tokens: b.remoteTokens, chats: b.chats, messageCount: b.messageCount, description: LIST[i][2], tags: b.tags, creator: ['saltmere', 'nightbus', 'quietroof', 'paperlantern', 'clockwork'][i % 5], creatorId: 'c' + (i % 5), bioImages: 3, online: true }))
  const notes = browse.map((b, i) => ({ id: `n${i}`, range: '24h', rank: i + 1, title: b.title, tags: b.tags, bioImages: 3, tokens: b.tokens, chats: b.chats, messageCount: b.messageCount, avatarStyle: '', avatarUrl: b.avatarUrl, bioTone: '', url: `https://janitorai.com/characters/${b.id}`, source: 'janitor', fetchedAt: ago(0), description: b.description, creator: b.creator }))
  const say = (id, isBot, text) => ({ id, isBot, isMain: true, text, at: ago(2), personaId: isBot ? null : 'p1' })
  const chat = {
    id: 'chat1', characterId: uuid(1), title: LIST[0][1], name: 'Wren', avatarUrl: img(0), greetings: [], allowProxy: true, personaId: 'p1', memory: '', updatedAt: ago(1),
    messages: [
      say(1, true, '*The door opens before you knock twice. She holds the lamp between you, like a question.*\n\n"Road’s closed. Storm’s been on it since noon." *Her eyes drop to your shoes, soaked through.* "You’d better come in, before the wind decides for you."'),
      say(2, false, '*I step inside and notice the table: two cups, both still warm.*\n\n"Were you expecting someone?"'),
      say(3, true, '*Wren looks at the cups for a moment too long.*\n\n"Wind’s turning north," she says, and moves one of them behind the logbook. "It does that."\n\n*She pulls out a chair for you anyway. Somewhere above, the great lamp groans, and turns, and lights an empty sea.*')
    ]
  }
  const looks = { temperature: 0.9, maxTokens: 0, context: 16000, topK: null, topP: null, repetitionPenalty: null, frequencyPenalty: null, prefillOn: false, prefill: '', forbidden: [], streaming: true, autoscroll: true, colorfulEditing: true, background: null, backgroundOpacity: null, backgroundBlur: null, fontSize: null, fontFamily: null, textColor: null, italicColor: null, editColor: null, boldColor: null, codeColor: null, dialogueColor: null }
  const entry = (id, name, key, content, more = {}) => ({ id, name, key, keysRaw: key.join(', '), content, enabled: true, constant: false, matchWholeWords: true, case_sensitive: false, keysecondary: [], keysecondaryRaw: '', selectiveLogic: 0, probability: 100, minMessages: 0, activationMode: 'standard', activationScript: '', inclusionGroupRaw: '', groupWeight: 100, prioritizeInclusion: false, keyMatchPriority: false, tags: [], comment: '', category: 'general', extensions: {}, ...more })
  const lore = {
    id: 'l0', janitorId: uuid(900), title: 'Saltmere coast', description: 'Everything a stranger would hear in the harbour pub.', depth: 4, theme: '', imageUrl: img(2), isPublic: false, isCodePublic: false, isCommentAllowed: false, characters: [uuid(1)], base: '', draftHash: 'x', dirty: false,
    entries: [
      entry('e1', 'The lighthouse', ['lighthouse', 'lamp', 'tower'], 'The Saltmere light has burned for 140 years. Keepers sign the logbook at dusk. One page, from last winter, has been cut out with a knife.'),
      entry('e2', 'Saltmere, the village', [], 'Forty houses, one pub, one road along the cliff. The road floods with every storm.', { constant: true }),
      entry('e3', 'The Marigold', ['Marigold', 'ship', 'wreck'], 'A cargo ship that never reached port. Nobody in Saltmere says its name after dark.'),
      entry('e4', 'Storm season', ['storm', 'wind', 'rain'], 'From November to March, boats stay tied and doors stay shut. Strangers are never turned away.'),
      entry('e5', 'Old Tobias', ['Tobias', 'pub'], 'Runs the Drowned Lantern. Remembers every face, and every debt.'),
      entry('e6', 'The second cup', ['cup', 'tea'], 'Wren always sets two cups. She will change the subject if asked.')
    ]
  }
  const settings = { storageDir: '', comfyUrl: 'http://127.0.0.1:8188', comfyWorkflow: '', comfyLan: false, comfyNegative: '', slotPrompts: {}, discordLinks: [], timezone: 'Europe/Paris', autoSync: true, manualUsername: '', presetTags: [], tracks: [], pages: {} }
  const base = { rotation: 0, opacity: 1, blend: 'normal', hidden: false, locked: false, outline: null, shadow: null }
  const text = (id, name, o) => ({ ...base, id, name, type: 'text', color2: null, bold: false, italic: false, align: 'center', spacing: 0, lineHeight: 1, stretch: 1, ...o })
  const adjust = { brightness: 0, contrast: 0.1, highlights: 0, shadows: 0, whites: 0, blacks: 0, saturation: 0.1, warmth: 0, tint: 0, blur: 0, pixels: 0, grain: 0, vignette: 0.35 }
  const image = { src: 'http://jcs.localhost/demo/poster.webp', width: 832, height: 1040 }
  const design = {
    id: 'd1', name: 'Rooftop poster', width: 832, height: 1040, background: '#12141f', botId: 'b2', updatedAt: ago(1), layers: [
      { ...base, id: 'i1', name: 'Image', type: 'image', x: 416, y: 520, width: 832, height: 1040, image, mask: null, original: null, crop: { x: 0, y: 0, width: 1, height: 1 }, flip: false, adjust },
      { ...base, id: 's1', name: 'Fade', type: 'shape', shape: 'fade', x: 416, y: 790, width: 832, height: 500, color: '#0b0c16', color2: null, thickness: 0, radius: 0 },
      text('t1', 'Big name', { text: 'SABLE', font: 'Anton', size: 236, x: 416, y: 770, width: 780, height: 290, color: '#ffffff' }),
      text('t2', 'Signature', { text: 'the rooftop is hers', font: 'Great Vibes', size: 84, x: 416, y: 925, width: 700, height: 110, color: '#ff8a7a', shadow: { color: '#f2645a', size: 26, x: 0, y: 0, strength: 0.9, neon: true } }),
      { ...base, id: 'f1', name: 'Frame', type: 'shape', shape: 'frame', x: 416, y: 520, width: 768, height: 976, color: '#ffffff', color2: null, thickness: 3, radius: 26, opacity: 0.7 }
    ]
  }
  const day = (id, start, grow, i) => Array.from({ length: 15 }, (_, d) => { const v = Math.round(start + grow * d + Math.sin(d * 1.3 + i) * grow * 0.7); return { id: `${id}-${d}`, botId: id, range: 'all', takenAt: ago((14 - d) * 24), source: 'janitor', chats: v, messageCount: v * 21, newChats: Math.round(v * 0.6), pageViews: v * 4, chatRate: 24.6 - i * 2, messagesPerChatter: 21 - i, sessionSeconds: 1140 - i * 90, favorites: Math.round(v / 9), quickSkips: 11 + i * 2 } })
  const answers = {
    'app.info': { version: '0.23.0', engine: '', userData: '', platform: 'linux', compatibility: false },
    'app.tokens': (texts) => texts.map((t) => Math.ceil(t.length / 4)),
    'auth.state': { status: 'connected', username: 'you', avatarUrl: img(6), blocked: null },
    'auth.credentialStatus': { saved: false, email: '', canSave: true, backend: '', help: '' },
    'setup.state': { running: false, step: '', lastRun: ago(3), found: ['profile', 'myCharacters', 'getCharacter', 'analytics', 'trending', 'searchTag', 'myLorebooks'], missing: [], message: '' },
    'update.state': { version: '0.23.0', found: null, look: 'ok', checkedAt: ago(1), how: 'install', progress: null },
    'settings.get': settings, 'settings.set': settings, 'settings.secretStatus': { pixaiKey: 'absent', tensorAccessKey: 'absent' },
    'bots.list': bots, 'bots.get': (id) => bots.find((b) => b.id === id), 'bots.update': (id, p) => Object.assign(bots.find((b) => b.id === id), p),
    'messages.list': (id) => [
      ['The storm', chat.messages[0].text],
      ['The logbook', '*The page for last night is still wet. Wren closes the logbook before you can read the name of the ship.*\n\n"Nothing docked," she says. "Nothing ever does."'],
      ['Morning after', '*Clear sky, flat sea. A third cup stands on the table.*\n\n"You slept late," Wren says, without turning around.'],
      ['The cut page', '*You find it folded inside the lamp room. It is her handwriting, and it is your name.*']
    ].map(([cardTitle, content], position) => ({ id: `m${position + 1}`, botId: id, position, cardTitle, content, isCustom: false, isSelected: !position })),
    'trending.list': notes, 'stats.list': bots.slice(0, 3).flatMap((b, i) => day(b.id, b.chats * 0.45, (b.chats * 0.55) / 14, i)),
    'browse.bots': { items: browse, total: 10, more: false }, 'browse.isFavorite': false, 'browse.notices': { items: [], total: 0, more: false }, 'browse.reviews': { items: [], total: 0, more: false },
    'browse.creators': { items: [], total: 0, more: false },
    'chats.partners': { items: [0, 1, 4, 3, 7, 5].map((i) => ({ characterId: uuid(i + 1), name: LIST[i][0], avatarUrl: img(i), count: 1 + (i % 3) })), total: 6, more: false },
    'chats.with': [{ id: 'chat1', label: 'The storm', updatedAt: ago(1), messages: 3 }], 'chats.open': chat,
    'chats.models': { active: 'janitor', models: [{ id: 'janitor', label: 'Janitor', proxy: false, prompt: 'janitor' }], userName: 'You', settings: looks, prompts: { janitor: null, proxy: null, openai: null, claude: null }, library: true, backgroundUrl: null },
    'personas.list': [{ id: 'p1', name: 'Alex', appearance: '', pronouns: '', avatar: '', avatarUrl: img(6) }],
    'lorebooks.list': [['l0', 'Saltmere coast', 6], ['l1', 'Night bus lines', 14], ['l2', 'The clock shop', 22]].map(([id, name, entries], i) => ({ folderId: null, id, janitorId: uuid(900 + i), draft: false, name, entries, characters: [uuid(i + 1)], theme: '', imageUrl: '', messages: 1200 - i * 300, kind: 'lorebook', updatedAt: ago(i * 20 + 2), fetchedAt: ago(0) })),
    'lorebooks.open': lore, 'lorebooks.fresh': { changed: false, doc: null }, 'lorebooks.cloning': null,
    'craft.list': [{ id: 'd1', name: design.name, width: 832, height: 1040, updatedAt: ago(1), thumb: image.src }], 'craft.get': design,
    'studio.state': { status: 'ready', note: '', groups: [], step: 0, steps: 0, preview: null, online: { pixai: { key: 'none', note: '' }, tensor: { key: 'none', note: '' } }, signIn: null }
  }
  answers['studio.images'] = { groups: [], next: null, total: 0, folders: [], root: null }
  answers['studio.sharing'] = { on: false, own: false, port: 8188, url: null, network: null }
  answers['studio.flows'] = [{ id: 'bleh', name: 'Text to image', mode: 'text', mine: false, engine: 'comfy' }]
  answers['studio.check'] = answers['studio.wake'] = answers['studio.state']
  window.__missing = new Set()
  window.bridge = {
    invoke: async (ns, method, args) => {
      const id = `${ns}.${method}`, found = answers[id]
      if (found === undefined) window.__missing.add(id)
      return { ok: true, value: structuredClone(typeof found === 'function' ? found(...args) : found === undefined ? (/list|folders|fonts|versions|queue|official|prompts|flows/i.test(method) ? [] : null) : found) }
    },
    on: () => () => undefined
  }
  localStorage.setItem('jcs.lore.test', '1')
  // La même heure à chaque fois.
  const Real = Date
  window.Date = class extends Real { constructor(...a) { super(...(a.length ? a : [now])) } static now() { return now } }
})()
