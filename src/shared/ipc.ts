/**
 * Contrat unique entre l'interface et Rust : `src-tauri/src/routes.rs` implémente `Api`, l'interface l'appelle par `api`.
 */
import type * as T from './types'

export interface Api {
  app: {
    info(): Promise<T.AppInfo>
    openStorage(botId: string | null): Promise<void>
    openExternal(url: string): Promise<void>
    /** Affichage de secours si l’écran bugue. Prend effet au prochain démarrage. */
    compatibility(on: boolean): Promise<void>
    /** La couleur du thème, en #rrvvbb : celle de la fenêtre, gardée pour le prochain démarrage. */
    look(colour: string, dark: boolean): Promise<void>
    copy(text: string): Promise<void>
    tokens(texts: string[]): Promise<number[]>
  }
  auth: {
    state(): Promise<T.AuthState>
    openLogin(): Promise<void>
    logout(): Promise<void>
    resume(): Promise<void>
    credentialStatus(): Promise<T.CredentialStatus>
    saveCredentials(email: string, password: string): Promise<T.CredentialStatus>
    forgetCredentials(): Promise<T.CredentialStatus>
  }
  janitor: {
    openPage(page: T.JanitorPage, param: string): Promise<void>
    queue(): Promise<T.QueueItem[]>
    cancelQueue(): Promise<void>
    readMediaPage(): Promise<T.MediaImage[]>
  }
  chats: {
    /** Bots avec qui j'ai discuté, du plus récent au plus ancien. */
    partners(page: number, search: string): Promise<T.BrowsePage<T.ChatPartner>>
    with(characterId: string): Promise<T.ChatRow[]>
    /** fresh = false : reprend la conversation déjà en mémoire. */
    open(chatId: string, fresh?: boolean): Promise<T.ChatDetail>
    create(characterId: string, personaId: string | null): Promise<string>
    remove(chatId: string): Promise<void>
    /** until : dernier message compris dans ce texte ; absent, il ne change pas. */
    memory(chatId: string, text: string, until?: number): Promise<T.ChatDetail>
    /** Le modèle du chat écrit la mémoire, puis elle est enregistrée. */
    summarize(chatId: string, options: T.ChatOptions): Promise<T.ChatDetail>
    models(): Promise<T.ChatModels>
    /** Seuls les réglages donnés changent, sur Janitor aussi. */
    configure(patch: Partial<T.ChatSettings>): Promise<T.ChatModels>
    prompts(): Promise<T.ChatPrompt[]>
    choosePrompt(slot: T.PromptSlot, id: string | null): Promise<T.ChatModels>
    /** id null : un nouveau prompt, aussitôt utilisé. */
    savePrompt(slot: T.PromptSlot, prompt: T.ChatPrompt): Promise<T.ChatModels>
    /** Choisit une image et la met derrière les conversations. null : annulé. */
    pickBackground(): Promise<T.ChatModels | null>
    send(chatId: string, text: string, options: T.ChatOptions): Promise<T.ChatDetail>
    reply(chatId: string, mode: T.ReplyMode, options: T.ChatOptions): Promise<T.ChatDetail>
    stop(chatId: string): Promise<void>
    pick(chatId: string, messageId: number): Promise<T.ChatDetail>
    greeting(chatId: string, text: string): Promise<T.ChatDetail>
    edit(chatId: string, messageId: number, text: string): Promise<T.ChatDetail>
    removeMessages(chatId: string, ids: number[]): Promise<T.ChatDetail>
  }
  browse: {
    bots(query: T.BrowseQuery): Promise<T.BrowsePage<T.BrowseBot>>
    bot(id: string): Promise<T.BrowseDetail>
    favorite(id: string, on: boolean): Promise<void>
    following(): Promise<T.Creator[]>
    follow(userId: string, on: boolean): Promise<void>
    creator(id: string): Promise<T.Creator>
    /** Rend l'adresse d'un document isolé, sans script, pour une page perso. */
    framePage(html: string): Promise<string>
    creators(search: string, page: number): Promise<T.BrowsePage<T.Creator>>
    reviews(characterId: string, sort: T.ReviewSort, page: number): Promise<T.BrowsePage<T.Review>>
    replies(reviewId: string): Promise<T.Review[]>
    postReview(characterId: string, text: string, positive: boolean): Promise<void>
    postReply(reviewId: string, text: string): Promise<void>
    likeReview(id: string, isReply: boolean): Promise<void>
    /** Réservé au créateur du bot. */
    pinReview(id: string, on: boolean): Promise<void>
    removeReview(id: string, isReply: boolean): Promise<void>
    /** Le GIF ou le sticker d'un commentaire. null : il n'existe plus. */
    gif(kind: 'gif' | 'sticker', slug: string): Promise<T.CommentGif | null>
    notices(page: number): Promise<T.BrowsePage<T.JanitorNotice>>
    /** Vide : toutes. */
    readNotice(id: string): Promise<void>
  }
  play: {
    show(url: string, bounds: T.PlayBounds): Promise<T.PlayState>
    move(bounds: T.PlayBounds): Promise<void>
    hide(): Promise<void>
    navigate(action: 'back' | 'forward' | 'reload' | 'home'): Promise<T.PlayState>
    state(): Promise<T.PlayState>
  }
  endpoints: {
    list(): Promise<T.EndpointConfig[]>
  }
  sync: {
    bots(): Promise<{ created: number; updated: number; removed: number }>
    definition(botId: string): Promise<void>
    /** Relit aussi les compteurs de mes bots. quiet : ce qui a moins d’une heure n’est pas relu. */
    stats(range: T.StatRange, quiet?: boolean): Promise<number>
    trending(): Promise<number>
    tag(tag: string, force: boolean): Promise<T.TagStat>
    mediaFolder(botId: string): Promise<T.MediaImage[]>
    lorebooks(): Promise<number>
    /** Relit un seul dossier (images et sous-dossiers). Vide = racine. */
    folder(folderId: string): Promise<void>
    /** Tout ce qui est validé : profil, bots, fiches, lorebooks, Media Library, stats, Trending. */
    all(): Promise<void>
  }
  setup: {
    /** Parcourt mes pages Janitor et valide les lectures reconnues. */
    run(): Promise<T.SetupState>
    state(): Promise<T.SetupState>
  }
  lorebooks: {
    list(): Promise<T.Lorebook[]>
    /** Mes dossiers : ils restent dans l'app, Janitor n'en sait rien. */
    folders(): Promise<T.LoreFolder[]>
    /** Sans id : un nouveau dossier. */
    saveFolder(id: string | null, name: string): Promise<T.LoreFolder>
    /** Ses lorebooks retournent dans la liste. */
    removeFolder(id: string): Promise<void>
    /** Null : hors de tout dossier. */
    place(id: string, folderId: string | null): Promise<void>
    /** Ma copie d'ici, tout de suite ; sinon la version de Janitor. */
    open(id: string): Promise<T.LorebookDoc>
    /** Relit Janitor. Mes changements non publiés ne sont jamais remplacés. */
    fresh(id: string): Promise<T.LorebookNews>
    /** Prend la version de Janitor à la place de la mienne. back : remet la mienne, telle qu'elle était. */
    reload(id: string, back?: boolean): Promise<T.LorebookDoc>
    create(): Promise<T.LorebookDoc>
    save(id: string, entries: T.LoreEntry[], dirty: boolean): Promise<void>
    /** Change les réglages, sur Janitor aussi si le lorebook y est. */
    settings(id: string, patch: Partial<T.LorebookSettings>): Promise<T.LorebookDoc>
    characters(id: string, uuids: string[]): Promise<void>
    /** Lorebooks et scripts d'un personnage, dans leur ordre. */
    order(characterId: string): Promise<T.ScriptRef[]>
    setOrder(characterId: string, scriptIds: string[]): Promise<void>
    /** Null : Janitor n'a pas répondu dans une forme connue. */
    cloning(id: string): Promise<boolean | null>
    setCloning(id: string, on: boolean): Promise<void>
    publish(id: string): Promise<T.LorebookDoc>
    remove(id: string): Promise<void>
    versions(id: string): Promise<T.LorebookVersion[]>
    version(id: string, number: string): Promise<T.LoreEntry[]>
    /** Fichier choisi sur l'ordinateur, non interprété. */
    pick(kind: 'json' | 'text'): Promise<T.TextFile | null>
    /** Enregistre les entrées en JSON dans Téléchargements. */
    export(id: string): Promise<string>
    /** Où un texte cesse d'être du JSON. */
    check(text: string): Promise<T.JsonFault | null>
  }
  personas: {
    list(): Promise<T.Persona[]>
    create(input: T.PersonaInput): Promise<T.Persona>
    update(id: string, input: T.PersonaInput): Promise<void>
    remove(id: string): Promise<void>
  }
  media: {
    list(): Promise<T.MediaFolder[]>
    /** Fenêtre de choix d'images ; seuls ces fichiers-là pourront être envoyés. */
    pick(): Promise<T.PickedFiles | null>
    download(url: string, name: string): Promise<string>
    /** Contenu d'une image de janitorai.com, en base64. */
    read(url: string): Promise<string>
  }
  write: {
    prepare(req: T.WriteRequest): Promise<T.PendingWrite>
    commit(token: string): Promise<T.WriteResult>
    cancel(token: string): Promise<void>
  }
  bots: {
    list(): Promise<T.BotCard[]>
    get(id: string): Promise<T.Bot>
    create(title: string): Promise<T.Bot>
    update(id: string, patch: T.BotPatch): Promise<T.Bot>
    /** Supprime aussi le bot sur Janitor quand il y est. */
    remove(id: string): Promise<void>
    versions(id: string): Promise<T.BotVersion[]>
    snapshot(id: string, note: string): Promise<void>
    restoreLocal(versionId: string): Promise<void>
  }
  /** Bots, lorebooks et prompts à plusieurs, avec un lien d'invitation. */
  team: {
    list(): Promise<T.Team[]>
    /** Rend le lien ; le même tant que le partage dure. */
    share(kind: T.TeamKind, id: string): Promise<T.Team>
    /** Rend ce que c'est, et l'identifiant de ma copie. */
    join(link: string): Promise<{ id: string; kind: T.TeamKind }>
    /** L'invitation que je viens de cliquer hors de l'app, une seule fois. */
    invited(): Promise<string | null>
    stop(id: string): Promise<void>
    read(id: string): Promise<T.TeamDoc>
    /** base : ce que je voyais avant ; mine : ce que j'ai écrit. Seulement les champs changés. */
    edit(id: string, seq: number, base: object, mine: object): Promise<T.TeamDoc>
    at(id: string, field: string | null): Promise<void>
    /** L'app passe derrière une autre : ce qui attend un ami part maintenant. */
    post(): Promise<void>
  }
  /** Les prompts qu'on se passe entre amis : un groupe par lien. */
  prompts: {
    list(): Promise<T.PromptBoard[]>
    /** Rend mon groupe, neuf s'il n'existe pas. */
    mine(): Promise<string>
    add(board: string, prompt: T.StudioRead): Promise<void>
    remove(board: string, id: string): Promise<void>
    /** Quitte le groupe d'un ami. */
    leave(board: string): Promise<void>
  }
  /** L'activité Discord, sur ordinateur. ready : l'app est connue de Discord ; open : il est ouvert et la montre. */
  discord: {
    state(): Promise<{ ready: boolean; open: boolean }>
    doing(text: string, botId: string): Promise<void>
  }
  messages: {
    list(botId: string): Promise<T.FirstMessage[]>
    save(messages: T.FirstMessage[]): Promise<void>
  }
  images: {
    list(botId: string): Promise<T.BotImage[]>
    import(botId: string, slot: T.SlotId): Promise<number>
    update(id: string, patch: T.ImagePatch): Promise<void>
    remove(id: string): Promise<void>
    download(id: string): Promise<string>
    /** Image composée par l'app (strip), en base64. */
    saveComposed(botId: string, slot: T.SlotId, base64: string): Promise<string>
    matchUrls(botId: string, media: T.MediaImage[]): Promise<number>
  }
  comfy: {
    ping(): Promise<string>
    cancel(): Promise<void>
    workflowInfo(): Promise<T.WorkflowInfo>
  }
  /** Studio → Create : ComfyUI sans ses nœuds, ou un site. */
  studio: {
    flows(): Promise<T.StudioFlow[]>
    catalog(flow: string): Promise<T.StudioCatalog>
    family(file: string, family: string): Promise<void>
    /** Le catalogue de PixAI ; pour Tensor.Art, le modèle dont words est le lien. base : ce avec quoi une LoRA doit aller, la famille chez PixAI, le modèle chez Tensor.Art. */
    searchOnline(site: T.StudioSite, what: 'model' | 'lora', words: string, base: string, offset: number): Promise<{ files: T.StudioFile[]; more: boolean }>
    /** Le prix d'une image avec ces réglages, sans rien envoyer de mon travail ; null s'il ne se connaît qu'à l'envoi. */
    price(settings: T.StudioSettings): Promise<number | null>
    /** Lit ma clé dans le presse-papiers, la vérifie et la garde. L'interface ne la voit jamais. */
    pasteKey(site: T.StudioSite): Promise<void>
    removeKey(site: T.StudioSite): Promise<void>
    /** La vraie page du site, où je me connecte et crée ma clé : l'app la prend dès qu'elle s'affiche. Posée à la place que l'écran lui donne. */
    signIn(site: T.StudioSite): Promise<void>
    /** Oublie mon compte PixAI sur cet ordinateur. */
    signOut(): Promise<void>
    signShow(bounds: T.PlayBounds): Promise<void>
    signMove(bounds: T.PlayBounds): Promise<void>
    signHide(): Promise<void>
    signReload(): Promise<void>
    signClose(): Promise<void>
    /** null si j'annule. */
    importFlow(): Promise<{ id: string; name: string } | null>
    removeFlow(id: string): Promise<void>
    state(): Promise<T.StudioState>
    /** Demande à ComfyUI s'il est là, sans le démarrer. */
    check(): Promise<T.StudioState>
    wake(): Promise<T.StudioState>
    /** Met des images dans la file, et rend leur groupe sans attendre. */
    generate(settings: T.StudioSettings, count: number, target?: { botId: string; slot: T.SlotId }): Promise<string>
    retry(group: string, size?: { width: number; height: number }): Promise<void>
    forget(group: string): Promise<void>
    /** Arrête l'image en cours ; rend combien d'images attendent encore. */
    cancel(group: string): Promise<number>
    /** Retire mes images en attente, jamais celles des autres. */
    clear(): Promise<void>
    images(query: T.StudioQuery): Promise<T.StudioPage>
    /** Relit le dossier de ComfyUI en arrière-plan. */
    refresh(): Promise<void>
    readText(text: string): Promise<{ settings: T.StudioRead; unknown: string[] }>
    readImage(base64: string): Promise<{ settings: T.StudioRead; unknown: string[] }>
    pickImage(): Promise<{ settings: T.StudioRead; unknown: string[] } | null>
    remove(id: string): Promise<void>
    download(id: string): Promise<string>
    openFolder(id: string): Promise<void>
    play(id: string): Promise<void>
    useFor(id: string, botId: string, slot: T.SlotId): Promise<string>
    sharing(): Promise<T.StudioSharing>
    share(on: boolean): Promise<T.StudioSharing>
  }
  /** PhotoCraft : créations, images et polices gardées dans le dossier de l'app. */
  craft: {
    list(): Promise<T.DesignCard[]>
    get(id: string): Promise<T.Design>
    /** thumb : l'aperçu, en base64. */
    save(design: T.Design, thumb: string): Promise<void>
    remove(id: string): Promise<void>
    pick(): Promise<T.CraftImage[]>
    /** Copie une image déjà montrée par l'app : bot (jamais perso), Media Library, création. */
    use(src: string): Promise<T.CraftImage>
    keep(base64: string): Promise<T.CraftImage>
    download(name: string, base64: string): Promise<string>
    fonts(): Promise<T.CraftFont[]>
    addFonts(): Promise<string[]>
    cutout(src: string): Promise<{ image: T.CraftImage; mask: T.CraftImage }>
    detail(src: string, options: T.DetailOptions): Promise<{ image: T.CraftImage; count: number }>
    /** Chaque image, 2 ou 4 fois plus grande, dans le même ordre. */
    upscale(srcs: string[], factor: 2 | 4): Promise<T.CraftImage[]>
  }
  trending: {
    list(): Promise<T.TrendingNote[]>
  }
  tags: {
    list(): Promise<T.TagStat[]>
    /** Tags officiels de Janitor, vides tant que le compte n'a pas été lu. */
    official(): Promise<string[]>
    saveManual(tag: string, total: number | null, topChats: number | null): Promise<void>
  }
  stats: {
    list(): Promise<T.StatSnapshot[]>
    saveManual(botId: string, range: T.StatRange, values: T.StatValues): Promise<void>
  }
  exports: {
    /** Fichiers posés dans Téléchargements ; rend leur chemin. */
    sheet(botId: string): Promise<string>
    json(botId: string): Promise<string>
    zip(botId: string): Promise<string>
    card(janitorId: string): Promise<{ path: string; definition: boolean }>
  }
  settings: {
    get(): Promise<T.Settings>
    set(patch: Partial<T.Settings>): Promise<T.Settings>
    chooseStorageDir(): Promise<T.Settings>
    secretStatus(): Promise<T.SecretStatus>
    setSecret(name: T.SecretName, value: string): Promise<T.SecretStatus>
  }
  backup: {
    create(): Promise<string>
    restore(): Promise<boolean>
  }
  update: {
    state(): Promise<T.UpdateState>
    /** Regarde sur GitHub. L'app le fait seule une fois par jour. */
    check(): Promise<T.UpdateState>
    /** Télécharge la nouvelle version, la vérifie, puis la met en place. .deb : ouvre sa page GitHub. */
    install(): Promise<void>
  }
  log: {
    list(): Promise<T.LogEntry[]>
  }
}

/** La même liste, lisible par un programme : un essai vérifie que chaque méthode existe côté Rust. */
export const API_SHAPE = {
  app: ['info', 'openStorage', 'openExternal', 'compatibility', 'look', 'copy', 'tokens'],
  auth: ['state', 'openLogin', 'logout', 'resume', 'credentialStatus', 'saveCredentials', 'forgetCredentials'],
  janitor: ['openPage', 'queue', 'cancelQueue', 'readMediaPage'],
  chats: ['partners', 'with', 'open', 'create', 'remove', 'memory', 'summarize', 'models', 'configure', 'prompts', 'choosePrompt', 'savePrompt', 'pickBackground', 'send', 'reply', 'stop', 'pick', 'greeting', 'edit', 'removeMessages'],
  browse: ['bots', 'bot', 'favorite', 'following', 'follow', 'creator', 'framePage', 'creators', 'reviews', 'replies', 'postReview', 'postReply', 'likeReview', 'pinReview', 'removeReview', 'gif', 'notices', 'readNotice'],
  play: ['show', 'move', 'hide', 'navigate', 'state'],
  endpoints: ['list'],
  sync: ['bots', 'definition', 'stats', 'trending', 'tag', 'mediaFolder', 'lorebooks', 'folder', 'all'],
  setup: ['run', 'state'],
  lorebooks: ['list', 'folders', 'saveFolder', 'removeFolder', 'place', 'open', 'fresh', 'reload', 'create', 'save', 'settings', 'characters', 'order', 'setOrder', 'cloning', 'setCloning', 'publish', 'remove', 'versions', 'version', 'pick', 'export', 'check'],
  personas: ['list', 'create', 'update', 'remove'],
  media: ['list', 'pick', 'download', 'read'],
  write: ['prepare', 'commit', 'cancel'],
  team: ['list', 'share', 'join', 'invited', 'stop', 'read', 'edit', 'at', 'post'],
  prompts: ['list', 'mine', 'add', 'remove', 'leave'],
  discord: ['state', 'doing'],
  bots: ['list', 'get', 'create', 'update', 'remove', 'versions', 'snapshot', 'restoreLocal'],
  messages: ['list', 'save'],
  images: ['list', 'import', 'update', 'remove', 'download', 'saveComposed', 'matchUrls'],
  comfy: ['ping', 'cancel', 'workflowInfo'],
  studio: ['flows', 'catalog', 'family', 'searchOnline', 'price', 'pasteKey', 'removeKey', 'signIn', 'signShow', 'signMove', 'signHide', 'signReload', 'signOut', 'signClose', 'importFlow', 'removeFlow', 'state', 'check', 'wake', 'generate', 'retry', 'forget', 'cancel', 'clear', 'images', 'refresh', 'readText', 'readImage', 'pickImage', 'remove', 'download', 'openFolder', 'play', 'useFor', 'sharing', 'share'],
  craft: ['list', 'get', 'save', 'remove', 'pick', 'use', 'keep', 'download', 'fonts', 'addFonts', 'cutout', 'detail', 'upscale'],
  trending: ['list'],
  tags: ['list', 'official', 'saveManual'],
  stats: ['list', 'saveManual'],
  exports: ['sheet', 'json', 'zip', 'card'],
  settings: ['get', 'set', 'chooseStorageDir', 'secretStatus', 'setSecret'],
  backup: ['create', 'restore'],
  update: ['state', 'check', 'install'],
  log: ['list']
} as const satisfies { [N in keyof Api]: readonly (keyof Api[N])[] }

/** Événements envoyés par Rust. */
export interface AppEvents {
  auth: T.AuthState
  queue: T.QueueItem[]
  /** Données locales modifiées en arrière-plan : l'interface recharge ces ressources. */
  changed: string[]
  /** La page de Janitor est finie avec ce bot : enregistré, ou abandonné. */
  written: { botId: string; ok: boolean }
  notice: { level: 'info' | 'success' | 'warning' | 'error'; message: string }
  comfy: { botId: string; done: number; total: number; message: string }
  retouch: { message: string }
  studio: T.StudioState
  setup: T.SetupState
  play: T.PlayState
  update: T.UpdateState
  team: T.Team[]
  teamDoc: T.TeamDoc
  /** Une invitation cliquée hors de l'app attend : team.invited() la rend. */
  invited: null
  chat: T.ChatLive
  /** Lien suivi dans une page perso : l'app décide quoi en faire. */
  frameLink: string
}

interface IpcFailure {
  message: string
  code: string
}
export type IpcEnvelope = { ok: true; value: unknown } | { ok: false; error: IpcFailure }

export interface Bridge {
  invoke(namespace: string, method: string, args: unknown[]): Promise<IpcEnvelope>
  on<K extends keyof AppEvents>(event: K, listener: (payload: AppEvents[K]) => void): () => void
}
