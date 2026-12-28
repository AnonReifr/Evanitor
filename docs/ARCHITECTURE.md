# Architecture

## Arborescence

```
src/                  interface (React), compilée dans dist-ui/ ; index.html en est la porte
  app/                démarrage (main), routes et fenêtre (App), menu (Rail), fond, recherche, accueil
  features/           une page = un dossier, avec tout ce qui ne sert qu'à elle
    discover/         catalogue, page d'un bot, créateurs et leur page perso, page Janitor
    chats/            conversations, personas, apparence du chat
    characters/       mes bots, la fiche et ses outils, statistiques, bot à deux
    lorebooks/        liste, puis Editor, EntryList, EntryForm, TestPanel, Panels, useDraft
    images/           Studio → Create : réglages, prompt, résultats, store
    gallery/, photocraft/, notifications/, settings/ (dont ChatSettings et Workers)
  components/         ce qui sert à plusieurs pages ; ui/ : boutons, fenêtres, menus ; BotCard et cardThemes : la carte de bot, unique
  platform/           seul endroit qui connaît Tauri : appels (api), événements, adresses des images
  lib/                outils de l'interface ; state : navigation, envoi, Undo
  rules/              règles pures, testées : lint, bio, bioThemes, script, images, chat…
  shared/             types/ (modèle de données), ipc.ts (contrat entre l'interface et Rust)
  styles/             index.css donne l'ordre des autres : il compte
src-tauri/            l'app (Rust, Tauri 2)
  gen/android/        projet Android ; JanitorPlugin.kt : page Janitor, coffre des clés, Téléchargements
  tauri.conf.json, capabilities/   CSP, permissions, paquets
  src/lib.rs          démarrage, fenêtre, navigation, protocole jcs://, synchronisation toutes les 6 h
    routes            une méthode de l'interface = une ligne
    db, migrations/, store, settings   SQLite
    import            reprise des données de l'ancienne version
    secrets           trousseau du système, DPAPI sous Windows, Keystore sous Android
    invite.rs         liens d'invitation : evanitor://, page web, bouton de Discord
    discord.rs        activité Discord, par sa prise locale (ordinateur seulement)
    team/             bot partagé : net (connexion, code), doc (ce qui se partage), merge (fusion à trois)
    update            mises à jour ; update/online.rs (Releases GitHub, tous les appareils), puis comment chacun se remplace : update/{linux,windows,android}.rs
    webview2          Windows : le chargeur WebView2 rangé dans l'unique .exe
    phone             lien avec JanitorPlugin.kt, Android seulement
    writes            écritures distantes : prepare, puis commit
    comfy, comfy_pc (celui de ce PC), craft (PhotoCraft), retouch (détourage, retouche ; PC), exports, backup, files, picture (WebP, miniatures), lorebooks, net, prefs
    studio/           Create : flow (workflows), catalog (modèles, LoRA), queue (file, progression), gallery (dossier output), meta (réglages lus dans une image)
    rules/            les règles de src/rules dont Rust a besoin
    janitor/          window (page cachée ; window/linux.rs, window/windows.rs et window/android.rs), client (file d'attente), traffic (en-têtes, enregistrements),
                      auth, cookies, chats, browse, ops, pages, protocol, setup, embed
    testport          pilotage par les essais, absent de la version livrée
tests/                règles (vitest)
tests/e2e/            app complète contre un faux Janitor
```

**Mises à jour.** Une seule source : les Releases du dépôt officiel, écrit dans `update/online.rs` (`HOME`) et non modifiable. L'app lit `releases/latest/download/update.json` à son ouverture, une fois par 24 h au plus (`settings::flag("update")` garde la date et ce qui a été trouvé), ou quand on clique « Check for updates ». Ce fichier est `{signed, signature}`, où `signed` est le texte `{version, notes, files: {appimage, deb, windows, apk}}` et chaque fichier a `name`, `size`, `sha256`. La signature ed25519 est vérifiée avec `KEY`. Pas d'API GitHub, donc ni jeton, ni compte, ni quota. Rien ne se télécharge ni ne s'installe sans clic ; un échec se lit dans Settings, sans message ailleurs. Puis, selon l'appareil :

- AppImage : `tauri-plugin-updater`, avec `latest.json` et une signature minisign faite avec la même clé (`scripts/sign.mjs`).
- .deb : ouvre la page de la version.
- Windows : télécharge et relit le SHA-256, renomme le programme ouvert en `.old.exe`, prend sa place. Le module de Tauri ne sait installer qu'un MSI ou un installateur NSIS, pas un .exe portable.
- Android : `JanitorPlugin.kt` refuse une version qui n'est pas plus récente, un autre paquet ou une autre clé de signature, puis ouvre l'installateur d'Android.

**Linux.** L'AppImage et le .deb se fabriquent dans un Ubuntu 22.04 isolé (`scripts/ubuntu.sh`, dossier `~/.cache/evanitor-ubuntu`), sans rien installer sur ce PC. Une app liée à la glibc d'un système récent refuse de s'ouvrir sur un plus ancien : la 0.16.0 demandait la 2.44, Mint 22 a la 2.39. `release.mjs` s'arrête si l'app demande plus que la 2.35.

`scripts/release.mjs` fabrique et range les fichiers dans `~/.local/share/janitor-creator-studio-updates/` ; il exige `resources/notes/<version>.md`. `scripts/publish.mjs` les envoie. `enligne.e2e.ts` et `windows.e2e.ts` essaient le tout contre une fausse page.

**Téléphone.** Sous 700 px (`lib/screen.ts`, variante Tailwind `small:`), une page est un en-tête d'une ligne (`PhoneHead`), un seul défilement (`.phone-page`) et des panneaux du bas (`Sheet`). `ecrans.e2e.ts` ouvre chaque page en 360×780 et mesure ce qui déborde, défile deux fois ou est trop petit pour un doigt.

**Choix et saisies.** Aucun élément natif sauf le sélecteur de fichiers : `AppSelect` (menu), `Choice` (boutons côte à côte jusqu'à trois choix courts, menu sinon), `Pickers.tsx` (nombre, couleur, date). `menus.e2e.ts` les essaie au clavier.

**GIF des commentaires.** `src/rules/comments.ts` sort `[[gif:klipy:…]]` et `:emoji:` du texte ; `components/Gif.tsx` demande l'image à Janitor par la file commune (`browse.gif`), n'accepte que les hôtes de KLIPY, et garde la réponse.

**Règles partagées.** Quelques règles servent à l'interface et à Rust. `tests/shared.test.ts` tire de `src/rules` les listes communes (`rules/shared.json`) et des cas d'essai (`rules/parity.json`) ; `cargo test` vérifie que Rust répond pareil. Après un changement dans `src/rules` : `UPDATE_SHARED=1 npx vitest run -c tests/vitest.config.ts tests/shared.test.ts`.

**Windows.** Même code, compilé depuis Linux pour `x86_64-pc-windows-gnu` ; un seul .exe, sans installateur. mingw lie `WebView2Loader.dll` : `webview2.rs` définit ses deux fonctions, et ouvre la DLL rangée dans le programme (`src-tauri/windows/`), posée dans `%LOCALAPPDATA%`. Sans WebView2, un message propose de le télécharger. La page Janitor est une fenêtre WebView2 en navigation privée : cookies par son `CookieManager`, scripts dans un monde isolé ouvert par le protocole DevTools (`Page.createIsolatedWorld`), sans jamais activer `Runtime`. « Open on Janitor » est une fenêtre fille (`embed/windows.rs`). Les secrets sont des fichiers chiffrés par DPAPI dans `vault/`. `JCS_E2E_PAL=windows` fait jouer l'ami, dans `team.e2e.ts`, par le programme Windows sous Wine, sans fenêtre : WebView2 n'y est pas essayé.

**Invitations.** `team.share` rend un lien `https://anonreifr.github.io/Evanitor/join/#CODE` : `join/index.html`, mise en ligne par `scripts/publish.mjs`, ouvre `evanitor://join/CODE`. Le code reste après le « # », que les navigateurs n'envoient pas. `invite.rs` reçoit le lien (module deep-link de Tauri, passé par single-instance si l'app est déjà ouverte), garde le code, envoie `invited`, et l'interface vient le chercher avec `team.invited()` : un clic reçu avant l'ouverture de la fenêtre n'est pas perdu. L'app portable s'enregistre elle-même pour ces liens à chaque lancement.

**Activité Discord.** `discord.rs` parle à la prise locale de Discord (`discord-ipc-N`), sans compte ni jeton. `lib/doing.ts` écrit la phrase, Rust ajoute soit le bouton GitHub, soit la place à rejoindre (`party` et `secrets.join` = le code) : Discord refuse les deux ensemble. Un changement toutes les 4 s au plus. `ACTIVITY_JOIN` finit dans `invite.rs`, comme un lien.

**À plusieurs.** Un bot, un lorebook ou un groupe de prompts (`Kind`, `team/doc.rs`) se partage de la même façon ; `lore.rs` et `prompts.rs` disent ce qu'un ami peut y changer. `team/net.rs` relie deux apps avec iroh, chiffré de bout en bout, par les relais publics de n0 seulement (`clear_ip_transports()` : personne ne voit l'IP de l'autre). Le code (16 signes, 79 bits) donne deux clés : celle de l'hôte, et celle que l'ami prouve connaître une fois le tuyau chiffré. Il est au trousseau (`team:<id>`), jamais dans la base. L'hôte fait foi : chacun envoie ses changements, l'hôte les fusionne (`merge3(base, le mien, le sien)`) et renvoie le résultat. L'interface parle à Rust de la même façon, ce qui garde le curseur en place. `src/rules/merge.ts` et `team/merge.rs` sont jumeaux. Ce que l'ami envoie passe par `clean*()` : champs connus, tailles bornées, et tout fichier reçu est relu comme une image avant d'être rangé. Les avatars voyagent en image, jamais en adresse. `may_publish()`, `may_set()` et `may_remove_image()` refusent côté Rust ce que l'interface de l'ami ne montre pas.

**Sans être là ensemble.** `team/post.rs` est une boîte aux lettres sur quatre relais Nostr publics : messages remplaçables (kind 30078, expiration 60 jours, renouvelés chaque semaine), coupés en morceaux de 32 Ko, compressés puis fermés en AES-256-GCM. Clé de signature, clé de chiffrement et adresses viennent toutes du code d'invitation. `team/away.rs` décide quand écrire : 8 s après la dernière lettre tapée (3 s sur téléphone), et à la fermeture. L'hôte dépose sa version entière (`ver`) et, pour chaque ami, le numéro du dernier changement reçu (`acks`) ; un ami dépose ses changements que l'hôte n'a pas encore, avec les précédents (`was`). Un changement arrivé en direct puis par la boîte ne compte donc qu'une fois. Verrous, toujours dans cet ordre : `TEAMS` puis la base, `TEAMS` puis `OFFICE`. Lire, fusionner et réécrire se font dans une seule transaction (`read_now`) : une écriture faite au même moment attend son tour ; `course.e2e.ts` ralentit la fusion (`JCS_SLOW_MERGE`) pour le vérifier. Essais : `absent.e2e.ts` contre trois faux relais, dont deux lents (`fakeMailbox.ts`), `JCS_POST=public` contre les vrais ; `partage.e2e.ts` pour les lorebooks et les prompts en direct.

## Règles de fonctionnement

**Interface isolée.** L'interface tourne dans WebKitGTK, ou dans la vue web d'Android, avec une CSP stricte et n'a droit qu'à une commande, `bridge`. Elle ne joint aucun site, sauf pour afficher des images https. Les images locales passent par `jcs://`, limité au dossier des bots ; `?w=` en donne une miniature WebP gardée en cache. Seule exception : la page perso d'un créateur (voir plus bas).

**Bac à sable de WebKit.** `prefs::apply()` l'active quand le bus de session, `bwrap` et `xdg-dbus-proxy` marchent. Sans eux, WebKit arrêterait l'app. Il est coupé dans l'AppImage, où ces outils ne se trouvent pas aux chemins attendus.

**Données.** Tout est dans `~/.local/share/app.janitorcreator.studio/`. Au premier démarrage, `import.rs` copie la base et les images de l'ancienne version, après une copie de sauvegarde dans `before-import/`. Les originaux sont seulement lus. Les secrets ne se reprennent pas : il faut se reconnecter et saisir ses clés.

**Requêtes Janitor.** `janitor/client.rs` tient une file unique : une requête à la fois, espacées d'au moins 1,05 s. Chaque appel est un `fetch` exécuté dans la page Janitor, dans un monde JavaScript isolé. L'en-tête `Authorization` que la page envoie elle-même reste en mémoire vive.

**Blocage.** Un 403, un 429 ou un challenge appelle `block()` : la file est vidée, la fenêtre s'affiche, et tout appel est refusé jusqu'à « Resume ». Un 401 rouvre la connexion.

**Analyse automatique.** Une fois connecté, `janitor/setup.rs` envoie les lectures GET écrites dans le code du site (`/hampter/profiles/mine`, `/hampter/characters/{id}`, `/hampter/script/mine`, `/hampter/media/files?folder_id=…`…), une par une, en occupant la file. Une lecture n'est retenue que si sa réponse contient chaque champ indispensable. Les écritures ne sont jamais retenues. `SETUP_VERSION` relance l'analyse quand l'app apprend une étape. Il n'y a aucun réglage à la main : `need()` lance `setup::learn()` quand une lecture demandée est inconnue, et `relearn_later()` refait l'analyse après une synchronisation incomplète, au plus une fois par heure.

**Formes propres à Janitor.** Les avatars sont des noms de fichiers : `janitor_image()` les sert depuis `ella.janitorai.com/bot-avatars/` ou `/avatars/`, comme le site. Les tags officiels portent un emoji, retiré par `clean_tag()`. Analytics renvoie des compteurs (`totals.views`, `totals.chats`, `totals.uniqueChatters`…) : `analytics_values()` en tire les taux avec les formules du site.

**Écritures.** `write.prepare` vérifie les règles, calcule le diff et rend un jeton. `write.commit` l'envoie. Le jeton sert une fois et expire après 10 minutes. L'ancienne valeur est enregistrée dans `versions` avant l'envoi, et le résultat dans `action_log`. Une restauration suit le même chemin, sans le linter.

**Trois clics.** Toute action part du menu et se termine en trois boutons au plus ; `tests/e2e/clics.e2e.ts` compte les vrais clics et échoue au-delà. `sendWrite` enchaîne `prepare` et `commit` : il n'y a pas de fenêtre de confirmation, le bouton sur lequel je clique est la décision. Un refus `LINT` porte le nom du champ, et la fiche y va.

**Undo.** `removeLater` (`lib/state`) cache l'élément, affiche « Undo » 10 secondes, puis exécute la suppression. Rien n'est envoyé avant la fin du délai ; fermer l'app l'annule.

**Mes bots seulement.** `sync_bots` n'accepte qu'une adresse `…/mine` et ignore tout bot dont `creator_id` n'est pas mon compte (la liste publique a la même forme). Après une lecture complète, `remove_foreign` retire les bots importés absents de la liste, sauf ceux où `has_local_work()` trouve du travail local, et après une copie de la base dans `cleanup/`.

**Deux façons d'écrire.** `janitor/protocol.rs` envoie directement ce que Janitor accepte sans vérification humaine : dossiers et fichiers de la Media Library, avatar, `POST /characters/{id}/publish`, `PATCH /characters/{id}` limité à `allow_proxy` et `showdefinition`. Un fichier part en trois temps (place réservée, `PUT` à l'adresse signée sans mon jeton, `upload-complete`), puis l'app attend la modération. Le contenu d'une fiche exige le Turnstile de Janitor : il part de sa vraie page.

**Formulaire pré-rempli.** `open_form` écrit le brouillon que le site garde lui-même (`localStorage.stores["characters-draft"]`) juste avant le chargement de la page Create ou Edit, contrôle les champs affichés et recoche la note de contenu (le site rouvre tout brouillon en Limitless). La page se remplit cachée ; `show_small` n'en montre qu'une petite fenêtre, bouton sélectionné, que `hide_small` range après l'envoi. S'il manque quelque chose, elle s'ouvre en grand. `wait_for_save` attend que la requête de la page soit acceptée après mon clic (30 minutes au plus, arrêt `STOPPED` si je ferme la fenêtre).

**Enregistrer une fiche.** `prepare_save` sert à `save` (Publish et Save), `fields`, `push`, `publish` et `restore` : il compare avec Janitor, applique les règles aux seuls champs qui changent et rend un seul aperçu. `run_save` enchaîne dossier et images, avatar, formulaire, réglages, visibilité, puis relit la fiche. `{ kind: 'files' }` n'envoie que des chemins choisis par `media.pick` (jeton `pickId`, 10 minutes) ; un chemin qui traverse un dossier `perso` est refusé.

**Chats.** `janitor/chats.rs` garde en mémoire les dernières conversations ouvertes et suit le site : le message est d'abord enregistré (`POST /chats/{id}/messages`), puis `generateAlpha` écrit la réponse, enregistrée à son tour. Le flux est lu dans le monde isolé de la page Janitor (`open_stream`) et arrive à l'interface par l'événement `chat`. `rules/chat.rs` contient la partie pure : corps de la requête, variantes, historique, lecture du flux. Un envoi ou un changement attend toujours la lecture en cours de la même conversation (`reading`), sinon cette lecture remplacerait la copie sur laquelle il travaille. Les actions de l'écran passent devant la synchronisation (`first`), au même rythme de 1,05 s.

**Proxys d'un chat.** Avec un proxy, Janitor prépare la demande et `ask_proxy` la transmet telle quelle, depuis une session vide sans cookie. Ce texte peut contenir la définition cachée d'un bot : il n'est ni affiché, ni noté, ni enregistré. Les clés viennent du profil Janitor, restent en mémoire côté Rust et n'atteignent jamais l'interface. Les refus de sécurité de Janitor (449) s'affichent et arrêtent la réponse.

**Page Janitor lente ou absente.** Les requêtes partent de la page dès qu'elle répond (`usable` : document ouvert sous Linux, message `ready` du script de l'app sous Android), sans attendre ses images ni ses pubs. Un chargement raté (`failed`) est repris à la requête suivante. Le jeton vient des cookies ou des requêtes de la page, et un jeton expiré n'est jamais envoyé : `find_token()` attend son renouvellement, une seule fois par page ouverte. L'analyse du compte prend une place dans la file par lecture, donc un clic passe avant la suite. Sur téléphone, la page cachée ne charge pas ses images. Une page montrée par l'app pour une vérification se range quand Janitor répond de nouveau. Essais : `tests/e2e/lenteur.e2e.ts`.

**Nombre sur les cartes.** Janitor montre `stats.message` à côté de la bulle, tronqué (2 199 → 2.1k), et garde `stats.chat` pour l'infobulle. `siteCount()` (`rules/analysis.ts`) fait pareil. Un bot lu avant la migration 7 montre « N chats » jusqu'à sa prochaine lecture. L'analyse du compte devine les champs par leur nom ; pour ces deux compteurs, `exact_counters()` (`janitor/ops.rs`) lit toujours `stats.message` et `stats.chat` quand ils existent, quel que soit le champ deviné.

**Settings.** Une colonne de sections toujours visible (un choix « Section » sur téléphone), et des lignes toutes pareilles : `SettingGroup`, `SettingRow` et `SettingSwitch` (`components/common.tsx`), le nom à gauche, le réglage à droite.

**À jour tout seul.** `useLive()` (`lib/state.ts`) relance une lecture à l'ouverture d'un écran, à intervalle régulier et au retour dans l'app, jamais quand elle est cachée. `useEveryMinute()` s'en sert pour Discover (première page de la liste affichée, sans toucher aux suivantes), My Characters, My Lorebooks et le dossier ouvert de la Media Library : une lecture par minute, silencieuse, et aucun bouton Refresh. La table `trending` n'est plus qu'une copie de secours, refaite toutes les 12 h : hors ligne, et pour les idées de concepts.

**Écran de chat.** `features/chats/Chats.tsx`, styles `.chat*`, `.msg*` et `.composer` dans `styles/chats.css`. `chatOpen(view)` dit si une conversation occupe l'écran : `App` retire alors le cadre, `Rail` cache la barre du bas, et le bouton retour passe par `closeChat()`, qui oublie les conversations fermées. Les listes natives (modèle, persona) sont posées, invisibles, sur leur texte. `tests/e2e/chat.e2e.ts` mesure la place des messages (70 % au moins), la hauteur de la saisie (104 px au plus) et tout débordement en largeur.

**Thèmes.** Un fichier par thème dans `styles/themes/`, tous avec les mêmes variables, nommées selon leur rôle ; `styles/theme.css` les donne aux classes de Tailwind et `lib/themes.ts` en tient la liste. `public/theme-boot.js` pose le thème choisi avant la première image, `lib/theme.ts` le change sans rien recharger, et `app.look` donne sa couleur à la fenêtre (Linux, Windows) ou aux barres du système (Android). Paris 3.0 est le thème de départ. Chaque thème a sa photo de fond, dessinée une fois par `app/Backdrop.tsx` ; celle de District, `assets/district-night.webp`, est déjà assombrie pour que le texte se lise partout. District (coins coupés `.cut`, boutons penchés, marque `//`) a ses formes à la fin de `styles/themes/district.css`. `lib/fit.ts` réduit un grand titre au nombre de lignes demandé par `--title-fit`, 0 pour ne rien faire. `tests/themes.test.ts` refuse une variable manquante, une couleur écrite en dur ou un contraste trop faible ; `scripts/page/pages.mjs <dossier> [thème]` photographie toutes les pages pour comparer.

**Une page sur Discover.** `app/Layers.tsx` garde la grille montée sous la page d'un bot ou d'un créateur : cachée par `content-visibility` et au repos (`lib/asleep.ts`), elle retrouve son défilement au retour. L'une et l'autre arrivent en fondu (150 ms). Aucune image ne se déplace : retiré le 27 décembre 2026, à la demande de l'utilisateur. Les temps viennent tous de `lib/motion.ts`.

**Ce qui se transforme.** `components/Morph.tsx` : `Pill` est le fond unique du choix actif (`layoutId` de Motion, nommé d'après la barre), `Swap` change une icône ou un mot en un autre à la même place, sans que rien bouge autour. `lib/turn.ts` fait entrer le nouvel écran dans le sens de la pilule ; une page du site posée par-dessus (`data-page`) ne glisse pas. Dans `components/PhoneHead.tsx`, la loupe et le cadre du champ portent les mêmes `layoutId`. Le moteur de Motion (`lib/motionFeatures.ts`) se charge après l'ouverture. Light, Off et « moins d'animations » passent par `Moving`.

**Panneau du chat.** `ChatPanel.tsx` réunit Settings, Memory et Customize : une colonne de la grille `.chat` à partir de 1200 px, posé par-dessus en dessous, `Sheet` sous 700 px. `chats.summarize` envoie la demande du site : `generateAlpha` en mode `SUMMARY_FULL`, ou `SUMMARY_LAST` avec les seuls messages après `summary_chat_id`, puis un `PATCH` du chat avec `summary` et le repère rendu par l'en-tête `x-summary-covered-through`. Sans cet en-tête, l'ancien repère reste. Un texte coupé ou arrêté n'est jamais enregistré. `useEscape` (`lib/escape.ts`) ferme ce qui flotte, le dernier ouvert d'abord.

**Essayer un bot.** Un bot en ligne ouvre un chat. Sinon la fiche part comme un premier envoi, en privé. Le clic sur la page de Janitor peut tarder : `run_save` finit par l'événement `written` (`botId`, `ok`), que « Test » attend pour ouvrir le chat, ou rendre à la fiche sa visibilité.

**Réglages du chat.** `features/settings/ChatSettings.tsx` réunit les changements de 600 ms en un seul envoi (`useDraft`), et `configure()` n'envoie que ce qui change. Janitor range ces réglages à deux endroits. L'affichage et les options (`chat_custom_*`, `text_streaming`, `enable_chat_autoscroll`) sont toujours dans le profil (`PATCH /profiles/mine`). Les réglages du modèle, les mots interdits et le prompt global y étaient aussi, mais Janitor les déplace compte par compte vers `/api-settings`, avec une bibliothèque de prompts (`/prompt-library`) ; le site n'écoute alors plus l'ancien endroit. `my_profile()` demande où ils sont (`materialized`, ou un refus 404, 409 ou 422 pour un compte pas encore déplacé). Si Janitor ne répond pas, rien n'est écrit, et le chat continue avec le profil. L'image de fond passe par `/upload/uploadFile` (`background-image`), avec la même règle « perso » que les autres envois. `features/chats/chatLook.ts` traduit les couleurs et la police en variables CSS, posées seulement sur les conversations (`.chat-text`) ; les polices du site sont livrées avec l'app (`fonts.css`).

**Vie privée des relevés.** `SENSITIVE_KEY` masque les clés d'API dans les extraits de réponses gardés par l'analyse ; `mask_old_records()` repasse au démarrage sur ceux enregistrés par une ancienne version.

**Catalogue.** `janitor/browse.rs` lit les bots, créateurs, commentaires, favoris, abonnements et notifications par les requêtes du site. Les favoris sont fusionnés avec une copie locale (`lib/browse.ts`) ; un cœur cliqué pendant la lecture garde le dernier mot. L'onglet Creators (`CreatorsTab.tsx`) lit `/profiles/search?mode=foryou` page par page ; seule la première est gardée quatre heures, dans `localStorage`. `setFollow` change l'écran d'abord et revient en arrière si Janitor refuse. La bio d'un bot est nettoyée puis affichée dans un iframe sandbox, sans script.

**Page perso d'un créateur.** `src/rules/creatorPage.ts` reconstruit le profil avec les classes CSS de Janitor, pour que le style du créateur s'y applique. Le HTML, nettoyé, est servi sous `jcs://page/<n>` dans un iframe `sandbox=""` : aucun script, aucun formulaire, CSP propre. Ce cadre seul peut charger des images, polices et feuilles de style https de sites tiers, sans cookie ni référent, jamais depuis une adresse privée. Tout lien y devient `jcs://link/…` : Rust bloque la navigation et émet `frameLink`. Les liens Janitor s'ouvrent dans l'app, ceux des autres sites sont copiés.

**Vraie page d'un chat.** « Open on Janitor » : `janitor/embed.rs` pose une vue WebKit, avec la session de la fenêtre Janitor, sur la zone que l'écran Chats lui réserve (`gtk::Overlay`). N'y s'ouvrent que des pages janitorai.com ; les connexions tierces passent par une petite fenêtre sans privilège. L'app n'injecte rien et ne lit rien dans cette page : c'est le vrai site, mes chats y comptent et utilisent mes réglages de proxy Janitor. La vue se retire quand un menu ou une fenêtre de dialogue s'ouvre par-dessus.

**Pas de fournisseur d'IA.** Depuis la 0.16.0, l'app n'écrit plus de texte par un modèle : OpenRouter, les proxys de l'app et les concepts ont été retirés. Les conversations passent par Janitor (`janitor/chats.rs`), avec son modèle ou un proxy enregistré sur le compte. La table `concepts` et la colonne `bots.concept` restent, pour les bots déjà créés ainsi.

**Android.** Le même code, avec trois différences.
- La page Janitor est une vue web ajoutée par `JanitorPlugin.kt` : derrière l'interface quand elle est cachée, au-dessus avec une barre « Back to the app » quand je dois agir, en bas de l'écran pour le clic Create / Update. Android n'a pas de monde JavaScript isolé : les questions de l'app et les scripts de Janitor partagent la page. Une réponse n'est acceptée que de `https://janitorai.com`, pour un numéro de question tiré au hasard. Aucune clé de proxy ou d'IA n'y passe.
- `shouldInterceptRequest` regarde les requêtes de la page sans les modifier ; un `PerformanceObserver` dit quand un enregistrement de fiche est accepté.
- Le plugin règle les bords de l'écran (encoche, barres, clavier) par une marge autour des vues, et le bouton retour : page Janitor, puis `window.__jcsBack` (fenêtre ouverte, écran d'avant), puis mise de côté de l'app.
La vue garde son nom de vue web : Google y refuse sa connexion, et l'app ne se fait pas passer pour Chrome. Les cookies de Janitor sont dans l'espace privé de l'app, comme le fait toute vue web ; ils ne partent pas dans la sauvegarde Google (`allowBackup="false"`).

**Affichage.** Le fond est dessiné une fois à la taille de la fenêtre (`Backdrop`), les flous derrière les images sont des miniatures agrandies (`Poster`), et le compte des tokens se fait en Rust (`app.tokens`). « Compatibility mode » pose `WEBKIT_DMABUF_RENDERER_FORCE_SHM=1` : `WEBKIT_DISABLE_DMABUF_RENDERER` réglait les mêmes bugs mais dessinait tout sur un seul cœur.

**Cookies de Janitor (`cookies.rs`).** Le site refuse toute demande dont les en-têtes dépassent 16 Ko (431). Un cookie rangé garde donc son domaine exact : libsoup ajoute un point à tout domaine relu, et sans correction un cookie propre à janitorai.com reviendrait en double. Les doubles sont retirés dès qu'ils apparaissent ; d'une ouverture à l'autre, seuls restent la session, les vérifications passées et 2 Ko de petits réglages. Sur un 431, l'app retire les doubles, puis le superflu, et renvoie la demande ; si la session seule est trop lourde, l'erreur `SESSION` arrête tout une seule fois. Android garde lui-même ses cookies : seul le superflu s'y retire.

**ComfyUI (`comfy.rs`, `comfy_pc.rs`).** `comfy_pc` lit ce que ComfyUI Desktop note dans `~/.local/share/comfyui-desktop-2` et `~/.config/comfyui-desktop-2` (installation, options, dossiers), sans rien y écrire, et lance le même serveur dans son propre groupe de processus ; il n'arrête que celui-là. Il écoute sur 127.0.0.1, plus l'adresse du réseau local si `comfyLan` est allumé ; jamais 0.0.0.0. Les retouches de PhotoCraft prennent, dans l'ordre : fichier importé, dernier de `/history` qui a donné une image et ne vient pas de l'app (`client_id`), le même gardé dans la base (`_comfyLast`), puis « Bleh ». Essais : `tests/e2e/comfy.e2e.ts` ; avec `JCS_REAL_COMFY=1`, sur le vrai ComfyUI de ce PC.

**Studio → Create (`studio/`, `features/images/`, `rules/create.ts`).** Un workflow est un fichier `resources/workflows/*.json` : le graphe exporté et sa correspondance (`map` : réglage → nœud et champ, `loras` : d'où part la chaîne et ce qu'elle rejoint), ses formats, son preset, ses mises en garde. `extends` reprend un autre fichier. Ajouter un workflow ne demande aucun code ; un export importé (`flow::understand`) reçoit sa correspondance tout seul et va dans le dossier de l'app. `catalog` lit tout dans ComfyUI (`/object_info`) : nœuds absents, fichiers introuvables, et la famille de chaque modèle d'après l'en-tête du `.safetensors`. `queue` garde chaque image demandée dans `studio_jobs` avant de l'envoyer : une app fermée retrouve les siennes par `/history`, sinon par le nom du fichier (`JanitorStudio/<début du numéro>`). La progression vient de `/ws`, l'horloge de `work` relit `/queue` toutes les 1,5 s. Cancel vise un seul `prompt_id` ; la file entière n'est jamais vidée. `gallery` lit le dossier output de ComfyUI Desktop sans rien y copier ; tout chemin contenant « perso » reste sur l'appareil, et supprimer met à la corbeille du système. Essais : `tests/create.test.ts`, `tests/e2e/create.e2e.ts`, avec le faux ComfyUI `tests/e2e/fakeComfy.mjs`.

**En ligne (`studio/online.rs`, `pixai.rs`, `tensor.rs`).** Un site se choisit comme un workflow (`flow: "pixai"` ou `"tensor…"`). `online.rs` tient la file de chaque site ; `pixai.rs` et `tensor.rs` ne disent que ses règles : clé, modèles, corps de la demande, sens des réponses (`Sent`, `Now`). La clé (`pixaiKey`, `tensorAccessKey`, dans le coffre) est lue du presse-papiers par Rust, jamais rendue à l'interface, et vérifiée par une question gratuite. Une demande coûte des crédits : `studio_jobs` passe de `new` à `sending` **avant** l'envoi, puis à `sent` avec le numéro du site. Une réponse perdue ou une app fermée pendant `sending` finit en échec expliqué et n'est jamais renvoyée. Sûrement pas partie (connexion refusée, file pleine, clé refusée), elle peut l'être. Une question toutes les 2 s par site, à tour de rôle entre ses trois plus anciennes images. Une image prête mais non téléchargée est redemandée sans fin, sans la clé, jamais refaite. ComfyUI et chaque site ont leur file : aucune demande ne passe de l'une à l'autre. PixAI : API v2, quatre lignes du même `batch` partagent une tâche, 5xx sans `code` = peut-être payée, miniatures `jcs://pixai/<uuid>`. Tensor.Art : API « openworks » de leur Agent Skill, avec l'en-tête `Echo-Access-Key`. Leur liste d'outils est publique ; `TOOLS` dit l'ordre des entrées de chacun, et un outil dont les entrées ne correspondent plus à leur liste disparaît au lieu de partir de travers. Quatre workflows (`tensor`, `tensor-image`, `tensor-edit`, `tensor-video`) ; `only` dans le catalogue dit ce que prend chaque modèle (`forModel`). Un modèle de la communauté est un numéro, trouvé par son lien et vérifié par une demande de prix gratuite ; `STARTERS` en met quelques-uns d'avance dans la liste. Eux seuls prennent LoRA, étapes et CFG, avec Qwen Edit et MiniMax H3 (`limits` : leurs bornes). `modes`, dans l'interface, rend à Edit et Video leur modèle et leurs LoRA. Prix : `studio.price` le donne avant le clic, `settings.price` part avec la demande et sert de plafond ; plus cher, `Sent::Asks` n'envoie rien et l'app montre « This costs … ». L'image de départ est redessinée avant l'envoi, pour ne pas donner le workflow qu'elle contient. Un nouveau site = un fichier et une ligne dans `Site`. Essais : `tests/e2e/pixai.e2e.ts` et `tensor.e2e.ts`, contre `fakePixai.ts` et `fakeTensor.ts`.

**Se connecter à Tensor.Art (`studio/signin.rs`, `signin/linux.rs`, `features/images/SignIn.tsx`).** Tensor.Art n'a pas de connexion pour les autres apps ; une clé d'accès, créée sur `tensor.art/settings/access-key`, est le seul lien officiel avec un compte. Sous Linux, l'app ouvre cette vraie page dans sa fenêtre (`WebContext` éphémère : aucun cookie gardé). Elle n'y clique et n'y remplit rien ; elle n'y lit qu'une clé entière (`ak_tensor…`, jamais une clé masquée), la vérifie, la range dans le trousseau et ferme la page. Une clé refusée n'est essayée qu'une fois. Ailleurs, la page s'ouvre dans le navigateur et la clé se colle. Essais : `signin.e2e.ts`.

**PixAI sans clé (`studio/signin.rs`, `signin/pixai.js`).** PixAI ne donne de clé qu'à ses abonnés, et ses conditions (pixai.art/terms, 4.4) n'autorisent la création que par son site ou son app : l'app n'appelle donc jamais son API privée. Sans clé (`Site::by_page`), une demande ne va pas dans la file : `signin::ask` ouvre `pixai.art/generator/image` par-dessus l'app et `pixai.js` y écrit les réglages. Il les relit un par un ; ce qui n'a pas pris revient dans `signIn.missing`, affiché en haut. Il ne clique jamais leur bouton Generate. L'état est écrit dans la page (`data-jcs-filled`), car WebKit peut oublier la mémoire du script : elle n'est jamais remplie deux fois sur mes retouches. Une LoRA se reconnaît à l'identifiant de sa miniature, pas à son nom ; un visiteur n'y a pas droit. « High Priority » (+1000 crédits), coché d'avance, devient « Low Priority » ; « Turbo » est réservé aux abonnés. La session (cookies et `localStorage`) est gardée dans le trousseau (`pixaiSession`), jamais en clair. Un téléchargement de la page arrive dans la galerie ; mes réglages ne l'accompagnent que si j'ai cliqué Generate et si sa forme est celle demandée. Avec une clé, rien ne change, et une clé refusée ne mène jamais à la page. Essais : `signin.e2e.ts` contre `fakePixaiPage.ts`, relevée sur la vraie page en visiteur.

**Son sous Linux (`tauri.conf.json`, `native/`, `build.rs`, `prefs.rs`).** Le GStreamer d'une AppImage ne cherche ses éléments qu'à côté de lui (`usr/lib/gstreamer-1.0`) : s'il n'en trouve aucun, WebKit s'arrête au premier son. `bundle.linux.appimage.files` y met donc ceux qu'il faut (`appsrc`, MP4, AAC, MP3, sortie PulseAudio) ; ils viennent des paquets de l'Ubuntu isolé (GStreamer 1.20, licence LGPL, sources sur https://packages.ubuntu.com/source/jammy/gst-plugins-good1.0). Hors AppImage, l'app prend ceux du système ; si `autoaudiosink` y manque, elle branche par `GST_PLUGIN_PATH` un remplaçant muet (`native/silent-audio.c`). Les vidéos demandent en plus `videoconvert`, `videoscale`, `videoparsersbad`, `openh264` (mp4), `matroska` et `vpx` (webm) ; Ogg et Opus ne sont pas pris en charge.

`take_turn` ne laisse passer qu'une retouche à la fois.

**PhotoCraft (`rules/craft.ts`, `rules/pixels.ts`, `features/photocraft/`, `craft.rs`, `retouch.rs`).** Une création est un JSON (`designs/<id>.json`) et un aperçu ; ses images sont des fichiers nommés par leur contenu (`designs/files`), servis par `jcs://craft/`. Au démarrage, `sweep` efface ceux qu'aucune création ne montre depuis un jour. `craft.use` refuse le dossier perso et tout ce qui n'est pas déjà dans l'app. `render.ts` dessine tout sur un canvas 2D : WebKit n'a pas de `ctx.filter`, donc flou et couleurs passent par `pixels.ts`, une fois par réglage. Détourage : deux modèles BiRefNet dans ComfyUI (nœud `RemoveBackground`), masques réunis, miettes retirées, puis couleur du décor retirée des bords. Le masque reste à part : les pinceaux le modifient, l'original n'est jamais touché. Retouche : détecteurs YOLOv8 lus par `tract` (Rust pur), zone agrandie, redessinée avec le workflow en cours, reposée en fondu. Agrandissement (`upscale`) : Real-ESRGAN Anime 4× dans ComfyUI, réduit de moitié pour 2× ; l'opacité passe aussi par le modèle, une découpe d'une seule couleur n'y envoie que son contour. La création garde ses mesures : `Design.sharp` dit combien de pixels du fichier final valent un point (`sharpen`, `outputSize`), et `canUpscale` partage ses limites avec `fits` en Rust. Un seul des deux modèles de détourage suffit : l'autre se télécharge en arrière-plan (`complete`), et `fetch` reprend un fichier `.part` par `Range`. Adresses et empreintes SHA-256 des modèles sont dans `retouch.rs`. Essais : `tests/craft.test.ts`, `tests/e2e/photocraft.e2e.ts` (`JCS_CRAFT_COMFY`, `JCS_CRAFT_IMAGE` et `JCS_CRAFT_FINDERS` pour le vrai rendu).

**Lorebooks (`lorebooks.rs`, `rules/lorebook.ts`, `features/lorebooks/`).** Une entrée reste l'objet JSON exact de Janitor : `view()` la lit, et un changement ne remplace que son champ, donc tout champ inconnu repart tel quel. L'ordre s'écrit comme le site (`priority` 1, 2, 3… et `insertion_order` 100, 200, 300…). Depth, Placement et Position d'une entrée n'apparaissent chez Janitor qu'une fois utilisés : `learn()` relève leur nom et leurs valeurs dans les entrées lues (`jcs.lore.fields`), rien n'est deviné. Le brouillon garde `base` (contenu publié) et `draftHash` ; `publish` relit Janitor juste avant, et rend l'erreur `CONFLICT` si l'un des deux a changé. `combine()` réunit alors les deux versions, entrée par entrée, et « Undo » rend l'ancien brouillon avec son ancienne base : il reste en conflit. Réglages, personnages, ordre et clonage partent tout de suite. Les dossiers (`lorebook_folders`, `lorebook_places`) ne quittent pas l'app : une place garde l'identifiant du brouillon ou de Janitor, et survit à la relecture du compte. `tryMessages()` est l'essai qui suit la frappe ; `activate()`, le tirage de Send. La liste ne dessine que les lignes visibles. Essais : `tests/e2e/lorebooks.e2e.ts`.

**Secrets.** Chaque secret est une entrée du trousseau du système (Secret Service), ou une valeur chiffrée par une clé AES du Keystore d'Android. Sans trousseau, rien n'est enregistré : la session dure jusqu'à la fermeture.

**Bio.** `bio.manualHtml` garde le HTML. L'éditeur (`features/characters/bioCanvas.ts`) est un cadre `contenteditable` sans aucun script de la bio, et n'écrit que sur une vraie modification. Le menu image ne propose que la Media Library (`GalleryPick.tsx`). Une image du bot pas encore en ligne, dans une ancienne bio, y est citée par son numéro, `jcs:<id>` : `shownBio` le remplace par le fichier du disque à l'écran, `final_bio` par son adresse à l'envoi, après l'avoir envoyée. Les bios en blocs d'avant (`manualHtml` nul) sont encore construites par `build_bio` ; la première lettre écrite les convertit.

**Dossier perso.** Des contraintes SQL imposent `is_private = 1` et interdisent toute URL publique. Les exports, l'envoi et la bio ne lisent que les images publiques.

## Correspondance des endpoints

Chaque opération a une `EndpointConfig`. Les chemins de champs s'écrivent ainsi :

| Écriture | Sens |
|---|---|
| `a.b` | champ de l'élément |
| `$.total` | champ de la racine de la réponse |
| `tags[].name` | un champ de chaque élément d'une liste |
| `https://…/{avatar}` | texte composé à partir d'un champ |

## Schéma SQLite

Les migrations sont dans `src-tauri/src/migrations/` et suivies par `PRAGMA user_version`. On n'en modifie jamais une déjà livrée : on en ajoute une.

```sql
-- Migration 1
CREATE TABLE settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL              -- JSON
);

CREATE TABLE bots (
  id               TEXT PRIMARY KEY,
  janitor_id       TEXT UNIQUE,    -- UUID du bot sur Janitor
  title            TEXT NOT NULL DEFAULT '',
  chat_name        TEXT NOT NULL DEFAULT '',
  status           TEXT NOT NULL DEFAULT 'idee'
                   CHECK (status IN ('idee','fiche','images','bio','pret','publie')),
  source           TEXT NOT NULL DEFAULT 'local' CHECK (source IN ('local','import','demo')),
  concept          TEXT,           -- JSON Concept
  sections         TEXT NOT NULL,  -- JSON PersonalitySections
  personality_raw  TEXT,           -- texte libre, prioritaire sur sections
  scenario         TEXT NOT NULL DEFAULT '',
  example_dialogs  TEXT NOT NULL DEFAULT '',
  tags             TEXT NOT NULL DEFAULT '[]',
  custom_tags      TEXT NOT NULL DEFAULT '[]',
  show_definition  INTEGER NOT NULL DEFAULT 0,
  allow_proxy      INTEGER NOT NULL DEFAULT 0,
  visibility       TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('private','public')),
  bio              TEXT NOT NULL,  -- JSON BioDoc
  script           TEXT NOT NULL,  -- JSON ScriptDoc
  avatar_url       TEXT,
  attitude         TEXT NOT NULL DEFAULT '',
  avatar_style     TEXT NOT NULL DEFAULT '',
  media_folder     TEXT NOT NULL DEFAULT '',
  media_folder_id  TEXT,
  planned_at       TEXT,
  published_at     TEXT,
  chats            INTEGER,
  remote_tokens    INTEGER,
  bio_image_count  INTEGER,
  checklist        TEXT NOT NULL DEFAULT '{}',
  remote           TEXT NOT NULL DEFAULT '{}', -- JSON : dernières valeurs connues sur Janitor
  folder           TEXT NOT NULL UNIQUE,  -- sous-dossier de bots/
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  CHECK (show_definition = 0 OR allow_proxy = 1)
);

CREATE TABLE messages (
  id          TEXT PRIMARY KEY,
  bot_id      TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  position    INTEGER NOT NULL,
  card_title  TEXT NOT NULL DEFAULT '',
  content     TEXT NOT NULL DEFAULT '',
  is_custom   INTEGER NOT NULL DEFAULT 0,
  is_selected INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX messages_bot ON messages(bot_id, position);

CREATE TABLE images (
  id         TEXT PRIMARY KEY,
  bot_id     TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  slot       TEXT NOT NULL,
  position   INTEGER NOT NULL DEFAULT 0,
  file       TEXT NOT NULL,        -- nom de fichier seul
  is_private INTEGER NOT NULL DEFAULT 0,
  qc         TEXT NOT NULL DEFAULT '{}',
  qc_status  TEXT NOT NULL DEFAULT 'todo' CHECK (qc_status IN ('todo','ok','rejected')),
  media_url  TEXT NOT NULL DEFAULT '',
  chosen     INTEGER NOT NULL DEFAULT 0,
  prompt     TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  -- Une image du dossier perso est toujours privée et n'a jamais d'URL publique.
  CHECK ((slot = 'perso') = (is_private = 1)),
  CHECK (is_private = 0 OR media_url = '')
);
CREATE INDEX images_bot ON images(bot_id, slot, position);

CREATE TABLE versions (
  id         TEXT PRIMARY KEY,
  bot_id     TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  origin     TEXT NOT NULL CHECK (origin IN ('local','remote')),
  note       TEXT NOT NULL DEFAULT '',
  snapshot   TEXT NOT NULL,        -- JSON
  created_at TEXT NOT NULL
);
CREATE INDEX versions_bot ON versions(bot_id, created_at);

CREATE TABLE concepts (
  id         TEXT PRIMARY KEY,
  data       TEXT NOT NULL,        -- JSON Concept
  status     TEXT NOT NULL DEFAULT 'proposed'
             CHECK (status IN ('proposed','accepted','dismissed')),
  bot_id     TEXT REFERENCES bots(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE trending (
  id           TEXT PRIMARY KEY,
  range        TEXT NOT NULL CHECK (range IN ('24h','weekly')),
  rank         INTEGER NOT NULL,
  title        TEXT NOT NULL DEFAULT '',
  tags         TEXT NOT NULL DEFAULT '[]',
  bio_images   INTEGER,
  tokens       INTEGER,
  chats        INTEGER,
  avatar_style TEXT NOT NULL DEFAULT '',
  avatar_url   TEXT,
  bio_tone     TEXT NOT NULL DEFAULT '',
  url          TEXT NOT NULL DEFAULT '',
  source       TEXT NOT NULL,
  fetched_at   TEXT NOT NULL
);

CREATE TABLE tag_stats (
  tag        TEXT PRIMARY KEY,
  total      INTEGER,
  top_chats  INTEGER,
  top_title  TEXT NOT NULL DEFAULT '',
  source     TEXT NOT NULL,
  fetched_at TEXT NOT NULL
);

CREATE TABLE stats (
  id                   TEXT PRIMARY KEY,
  bot_id               TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
  range                TEXT NOT NULL CHECK (range IN ('7d','all')),
  taken_at             TEXT NOT NULL,
  source               TEXT NOT NULL,
  chats                INTEGER,    -- compteur de la carte = vraie valeur
  new_chats            INTEGER,    -- Analytics, sous-évalué (web uniquement)
  page_views           INTEGER,
  chat_rate            REAL,
  messages_per_chatter REAL,
  session_seconds      REAL,
  favorites            INTEGER,
  quick_skips          REAL
);
CREATE INDEX stats_bot ON stats(bot_id, range, taken_at);

CREATE TABLE endpoints (
  op         TEXT PRIMARY KEY,
  config     TEXT NOT NULL,        -- JSON EndpointConfig
  updated_at TEXT NOT NULL
);

CREATE TABLE discovery (
  id           TEXT PRIMARY KEY,
  at           TEXT NOT NULL,
  method       TEXT NOT NULL,
  url          TEXT NOT NULL,
  status       INTEGER,
  request_body TEXT NOT NULL DEFAULT '',
  sample       TEXT NOT NULL DEFAULT ''
);

CREATE TABLE action_log (
  id        TEXT PRIMARY KEY,
  at        TEXT NOT NULL,
  bot_id    TEXT,                  -- conservé même si le bot est supprimé
  bot_title TEXT NOT NULL DEFAULT '',
  action    TEXT NOT NULL,
  field     TEXT NOT NULL DEFAULT '',
  before    TEXT,
  after     TEXT NOT NULL DEFAULT '',
  ok        INTEGER NOT NULL,
  detail    TEXT NOT NULL DEFAULT ''
);
CREATE INDEX action_log_at ON action_log(at);

-- Migration 2
-- Analyse automatique : à quelle étape chaque requête a été vue.
ALTER TABLE discovery ADD COLUMN context TEXT NOT NULL DEFAULT '';

CREATE TABLE lorebooks (
  janitor_id TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  entries    INTEGER,
  characters TEXT NOT NULL DEFAULT '[]',  -- JSON : bots liés
  updated_at TEXT,
  fetched_at TEXT NOT NULL
);

-- Le bot exemple n'existe plus.
DELETE FROM bots WHERE source = 'demo';
DELETE FROM trending WHERE source = 'demo';
DELETE FROM stats WHERE source = 'demo';

-- Migration 3
-- Copie locale de ma Media Library.
CREATE TABLE media_folders (
  janitor_id TEXT PRIMARY KEY,
  name       TEXT NOT NULL DEFAULT '',
  parent_id  TEXT,
  files      TEXT NOT NULL DEFAULT '[]',  -- JSON : [{url, name}]
  fetched_at TEXT NOT NULL
);

-- Migration 4
-- Discover : début de la description et créateur des bots du Trending.
ALTER TABLE trending ADD COLUMN description TEXT NOT NULL DEFAULT '';
ALTER TABLE trending ADD COLUMN creator TEXT NOT NULL DEFAULT '';
-- Studio : réglages de génération de chaque image (taille, sampler, seed…).
ALTER TABLE images ADD COLUMN meta TEXT NOT NULL DEFAULT '{}';

-- Migration 5
-- Le content rating (Limited / Limitless) est un réglage à part chez Janitor, pas un tag.
ALTER TABLE bots ADD COLUMN nsfw INTEGER NOT NULL DEFAULT 1;
UPDATE bots SET nsfw = 0 WHERE EXISTS (SELECT 1 FROM json_each(bots.tags) WHERE lower(value) = 'limited');
UPDATE bots SET tags = (SELECT json_group_array(value) FROM json_each(bots.tags) WHERE lower(value) NOT IN ('limited', 'limitless'));
-- Tous les messages partent sur Janitor, dans l'ordre : le message choisi devient le premier.
UPDATE messages SET position = -1 WHERE is_selected = 1;

-- Migration 6
-- Musique de la fiche (identifiant SoundCloud) et lorebooks à relier au prochain envoi (NULL = inchangés).
ALTER TABLE bots ADD COLUMN music TEXT NOT NULL DEFAULT '';
ALTER TABLE bots ADD COLUMN lorebooks TEXT;

-- Lorebooks en cours d'écriture : rien ne part sur Janitor avant Publish.
CREATE TABLE lorebook_drafts (
  id         TEXT PRIMARY KEY,
  janitor_id TEXT UNIQUE,
  data       TEXT NOT NULL,           -- JSON : LorebookDoc
  updated_at TEXT NOT NULL
);

-- Migration 7
-- Nombre de messages échangés : c'est lui que les cartes de Janitor montrent, pas le nombre de chats.
ALTER TABLE bots ADD COLUMN message_count INTEGER;
ALTER TABLE trending ADD COLUMN message_count INTEGER;

-- Migration 8
-- Les relevés gardent aussi le nombre de messages : c'est le chiffre des cartes de Janitor.
ALTER TABLE stats ADD COLUMN message_count INTEGER;

-- Migration 9
-- La liste des lorebooks montre leur image, leur couleur et leur usage ; kind sépare les lorebooks des scripts en code.
ALTER TABLE lorebooks ADD COLUMN theme TEXT NOT NULL DEFAULT '';
ALTER TABLE lorebooks ADD COLUMN image_url TEXT NOT NULL DEFAULT '';
ALTER TABLE lorebooks ADD COLUMN messages INTEGER;
ALTER TABLE lorebooks ADD COLUMN kind TEXT NOT NULL DEFAULT 'lorebook';

-- Migration 10
-- Studio : les images de ComfyUI (le dossier output et celles de l'app), et la file de l'app, qui survit à une fermeture.
CREATE TABLE studio_images (
  id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, folder TEXT NOT NULL DEFAULT '', group_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'image',
  width INTEGER, height INTEGER, bytes INTEGER NOT NULL DEFAULT 0, at INTEGER NOT NULL, meta TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'done', perso INTEGER NOT NULL DEFAULT 0, own INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX studio_images_group ON studio_images (group_id);
CREATE INDEX studio_images_at ON studio_images (at);
CREATE TABLE studio_jobs (
  id TEXT PRIMARY KEY, group_id TEXT NOT NULL, position INTEGER NOT NULL, prompt_id TEXT, status TEXT NOT NULL DEFAULT 'new',
  settings TEXT NOT NULL, target TEXT, error TEXT, detail TEXT, created INTEGER NOT NULL
);
CREATE INDEX studio_jobs_group ON studio_jobs (group_id, position);

-- Migration 11
CREATE TABLE teams (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('bot', 'lorebook', 'prompts')),
  role TEXT NOT NULL CHECK (role IN ('owner', 'friend')),
  owner_name TEXT NOT NULL DEFAULT '',
  known TEXT,
  ended INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE prompt_boards (
  id TEXT PRIMARY KEY,
  data TEXT NOT NULL,           -- JSON : SharedPrompt[]
  created_at TEXT NOT NULL
);

-- Migration 12
-- Studio en ligne : le moteur de chaque image, la tâche partagée par une série de quatre, et l'heure de l'envoi.
ALTER TABLE studio_jobs ADD COLUMN engine TEXT NOT NULL DEFAULT 'comfy';
ALTER TABLE studio_jobs ADD COLUMN batch TEXT;
ALTER TABLE studio_jobs ADD COLUMN sent_at INTEGER;

-- Migration 13
-- Dossiers des lorebooks : rangés ici seulement, Janitor n'en sait rien. Pas de lien vers « lorebooks », refait à chaque lecture du compte.
CREATE TABLE lorebook_folders (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE TABLE lorebook_places (
  lorebook_id TEXT PRIMARY KEY,
  folder_id TEXT NOT NULL REFERENCES lorebook_folders(id) ON DELETE CASCADE
);
```

## API de l’interface

Chaque méthode passe par la commande `bridge` (espace, méthode, arguments). La réponse est `{ ok: true, value }` ou `{ ok: false, error: { code, message } }`, avec un message en anglais, comme toute l'interface. Rust refuse tout appel qui ne vient pas de la fenêtre principale.

```ts
export interface Api {
  app: {
    info(): Promise<T.AppInfo>
    openStorage(botId: string | null): Promise<void>
    openExternal(url: string): Promise<void>
    /** Affichage de secours si l’écran bugue. Prend effet au prochain démarrage. */
    compatibility(on: boolean): Promise<void>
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
```
