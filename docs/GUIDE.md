# Guide d’Evanitor

Présentation et téléchargement : [README](../README.md). Fonctionnement interne : [ARCHITECTURE](ARCHITECTURE.md).

S’appelait « Janitor Creator Studio » jusqu’à la version 0.16.0. Le dossier des données, les clés et les identifiants internes gardent l’ancien nom : les changer ferait perdre les données et les mises à jour.

Application Linux, Windows et Android (Tauri 2, Rust) pour concevoir, écrire, vérifier, publier et suivre tes bots Janitor AI. Tout est enregistré sur ton appareil.

Elle ne contacte que ces services : janitorai.com avec ta session, un proxy si tu en as choisi un dans tes réglages Janitor, SoundCloud si tu ouvres un bot qui a une musique, les relais publics d'iroh (n0.computer) tant que tu partages un bot avec un ami, GitHub pour chercher ses mises à jour, PixAI ou Tensor.Art si tu les choisis dans Studio, et ComfyUI sur ton ordinateur. Il n'y a pas de télémétrie.

## Installer

Pour les autres, tout est sur la page de téléchargement (voir « Mettre en ligne »). Sur ce PC, `npm run release` range les fichiers dans `~/.local/share/janitor-creator-studio-updates/`.

### Debian, Ubuntu, Mint (.deb)

```bash
sudo apt install ~/.local/share/janitor-creator-studio-updates/Evanitor.deb
```

### Autres distributions, dont Arch et CachyOS (AppImage)

```bash
chmod +x Evanitor.AppImage
./Evanitor.AppImage
```

### Windows (un seul fichier)

1. Mets `Evanitor.exe` dans un dossier à toi, par exemple Documents, et ouvre-le. Il n'y a rien à installer. Il faut Windows 10 ou 11, en 64 bits.
2. **Windows affiche « Windows a protégé votre ordinateur »** : l'app n'est pas signée, un certificat est payant. « Informations complémentaires », puis « Exécuter quand même ». À faire une seule fois.
3. Si WebView2, le moteur web de Windows, manque, l'app propose de le télécharger chez Microsoft.
4. Les données ne sont pas à côté du fichier, mais dans `%APPDATA%\app.janitorcreator.studio`. Le déplacer, le renommer ou le remplacer ne les touche pas.

**Tu avais l'installateur de la 0.12.0 ?** Ouvre le nouveau fichier : il reprend les mêmes données. Désinstalle ensuite l'ancienne, sans cocher la suppression des données.

Sous Windows, l'app ne démarre pas ComfyUI et ne l'ouvre pas au téléphone : ouvre-le toi-même d'abord.

### Android (APK)

1. Copie l'APK signé sur le téléphone et ouvre-le. Android demande une fois d'autoriser l'installation depuis cette source.
2. Il faut Android 10 ou plus récent, un appareil arm64 (tous les Samsung récents), et « Android System WebView » à jour dans le Play Store.
3. **Tu te connectes avec Google ?** Google refuse sa connexion dans une page intégrée à une app. Sur la page de Janitor, choisis la connexion par email, puis « Forgot password » : un code reçu par email te fait choisir un mot de passe. Ensuite, connecte-toi avec ton email et ce mot de passe. À faire une seule fois, ton compte Google continue de marcher ailleurs.
4. **Reprendre tes bots du PC** : Settings > Backup > « Back up everything » sur le PC, copie le ZIP sur le téléphone, puis « Restore a backup ». Les deux appareils ne se synchronisent pas entre eux.

Pour fabriquer l'APK, voir « Fabriquer l'APK » plus bas.

### Mettre à jour

L'app regarde la page GitHub une fois par jour au plus, à son ouverture. S'il y a une nouvelle version, elle te dit laquelle et ce qu'elle change. Rien ne se télécharge ni ne s'installe sans ton clic, et ton PC peut être éteint.

Settings > About and updates montre ta version, les nouveautés, « Check for updates » et **Update**.

- **Linux (AppImage) et Windows** : **Update** télécharge, vérifie la signature, remplace l'app et la rouvre.
- **Android** : **Update** télécharge l'APK, le vérifie, puis ouvre l'installateur d'Android. La première fois, le téléphone demande d'autoriser l'app à installer des mises à jour.
- **Debian (.deb)** : le bouton ouvre la page GitHub : installe le nouveau paquet comme le premier.

Tes données et ta connexion restent en place. Si GitHub ne répond pas, l'app marche normalement.

- **Jusqu'à la version 0.12.0**, installe la suivante à la main une fois : l'ancienne ne cherche rien en ligne.
- **Samsung bloque l'installation ?** Désactive « Auto Blocker » dans Paramètres > Sécurité et confidentialité, le temps d'installer.

### Mettre en ligne

1. Écris les nouveautés, en anglais, dans `resources/notes/<version>.md` : l'app les montre à tout le monde.
2. `npm run release` augmente le numéro de version et fabrique l'AppImage, le .deb, le .exe et l'APK. Compte quelques minutes. `npm run release -- minor` ou `-- 1.2.3` choisit le numéro. Les fichiers arrivent dans `~/.local/share/janitor-creator-studio-updates/` : ouvre l'AppImage pour l'essayer.
3. `npm run publish` la met en ligne pour tout le monde. Les apps installées la voient dans la journée.

La page est `README.md`, ses images sont dans `resources/page/`. `node scripts/page/captures.mjs` refait les images avec la vraie interface et un compte d'exemple (après `npm run ui:build`) ; les badges `badge-*.svg` y sont aussi, car GitHub affiche mal ceux qui viennent d’un site trop lent ; `npm run publish -- code` met en ligne le code et la page, sans nouvelle version.

`npm run publish` envoie aussi le code tel qu’il est enregistré dans Git (dernier commit), sans l’historique ni le journal `docs/AVANCEMENT.txt`. Il s’arrête s’il y trouve une clé ou un chemin de ce PC. Il faut être connecté à GitHub une fois : `~/.local/share/janitor-creator-studio-tools/gh auth login`.

**La clé des mises à jour**, `~/Android/janitor-creator-studio-updates.pem`, signe chaque version : l'app refuse ce qui ne vient pas d'elle. Garde une copie hors de ce PC, avec la clé Android. Si tu la perds, tout le monde devra retélécharger l'app à la main.

### Tes données de l'ancienne version

Au premier démarrage, l'app copie la base et les images de la version Electron (`~/.config/janitor-creator-studio/`). Les originaux sont seulement lus : rien n'y est modifié ni effacé. Une copie de l'ancienne base reste aussi dans `before-import/`, à côté de la nouvelle.

Une chose est à refaire, parce qu'elle était chiffrée pour l'ancienne app : te connecter à Janitor.

### Trousseau

Le trousseau du système chiffre ta session Janitor, celle de PixAI, ton mot de passe, et tes clés PixAI et Tensor.Art. Sur Android, c'est le coffre du téléphone (Keystore) qui les chiffre.

| Bureau | À installer |
|---|---|
| GNOME, niri, sway, Hyprland, i3 | `sudo apt install gnome-keyring` ou `sudo pacman -S gnome-keyring` |
| KDE Plasma | KWallet, à activer dans Configuration du système |

Ouvre une nouvelle session après l'installation. Sans trousseau, rien n'est écrit en clair : il faut se reconnecter à Janitor à chaque ouverture, et les clés PixAI et Tensor.Art restent en mémoire jusqu'à la fermeture.

Sous Windows, il n'y a rien à installer : DPAPI, le chiffrement de Windows, protège les secrets avec ton compte Windows.

## Travailler à deux : bots, lorebooks et prompts

1. Ouvre le bot ou le lorebook, puis **Invite a friend**. Pour les prompts : Studio > Create > **Shared**, puis **Invite a friend**. Le lien est copié : envoie-le à ton ami. Si Discord est ouvert, tu peux aussi appuyer sur **+** dans un salon et l'inviter à rejoindre Evanitor.
2. Ton ami clique le lien, ou « Rejoindre » dans Discord : l'app s'ouvre sur ce que tu partages. Il doit l'avoir ouverte une fois avant. Il peut aussi coller le lien dans Characters > **Join a friend**. Il n'a pas besoin d'être connecté à Janitor, mais son avatar ne s'affiche que s'il l'est.
3. Vous modifiez la fiche en même temps. Vos avatars Janitor s'affichent en haut, et à côté du champ où chacun écrit.

- **Seul le propriétaire publie.** Sur un bot, l'ami modifie les textes et les tags, et ajoute des images ; il ne peut pas supprimer les tiennes. Dans un lorebook, il écrit, ajoute, range et supprime des entrées ; le nom, les réglages, les personnages et le code des scripts restent à toi. Il ne peut pas inviter quelqu'un d'autre.
- **Prompts** : rien ne part tout seul. **Share my prompt** envoie celui que tu as écrit, « Share prompt » dans le « ⋯ » d'une image envoie le sien, avec modèle, LoRA, étapes et CFG, jamais l'image. Un clic sur un prompt de la liste le reprend avec ses réglages ; ce que ton ComfyUI n'a pas est signalé.
- **Ce qui ne part jamais** : images perso, clés, session, compte. L'ami reçoit des copies allégées de tes images (1 400 px au plus).
- **Vous n'avez pas besoin d'être là en même temps.** Ce que l'un écrit attend l'autre dans une boîte aux lettres chiffrée, 60 jours au plus, et se réunit à l'ouverture de son app. On peut même entrer par le lien pendant que l'autre est absent. Les images, elles, ne passent que lorsque vous êtes là tous les deux. À trois ou plus, ce qu'écrit un ami arrive aux autres une fois que l'app du propriétaire s'est ouverte.
- Quand vous écrivez tous les deux, les textes sont fusionnés. Si vous avez changé les mêmes mots, les deux textes sont gardés, l'un après l'autre.
- **Revenir en arrière** : pour un bot, une version « Before … joined » est gardée à l'arrivée de chaque ami, et « Before …’s changes » avant ce qu'il a écrit en ton absence (liste Version).
- **Le lien marche jusqu'à « Stop sharing »**, et pour toute personne qui l'a. Ensuite, chacun garde sa copie ; celle de l'ami ne peut pas être publiée.

Tout est chiffré d'une app à l'autre et passe par les relais publics gratuits d'iroh, qui ne peuvent rien lire. Ni toi ni ton ami ne voyez l'adresse IP de l'autre. Ces relais sont prévus pour essayer et développer : leur débit est limité, et rien ne garantit qu'ils marchent toujours.

La boîte aux lettres, ce sont quatre relais Nostr publics et gratuits (relay.primal.net, nos.lol, offchain.pub, relay.nostr.net). Ils gardent un paquet chiffré, sans nom ni titre, et l'app le dépose chez les quatre pour qu'une panne ne perde rien. Un relais voit l'adresse IP de l'app qui lui parle, comme n'importe quel site. Rien n'y va tant que tu ne partages rien. « Stop sharing » vide la boîte.

## L'activité Discord

Sur ordinateur, Discord montre à tes amis ce que tu fais dans l'app (« Chatting with Mira », « Creating Mika »), avec un bouton vers la page GitHub. Discord ne te montre pas ce bouton sur ton propre profil. Pendant que tu partages un bot, la place à rejoindre remplace le bouton : Discord interdit les deux en même temps.

Ça s'arrête dans Settings > General > **Show my activity on Discord**. Rien ne part si Discord est fermé. L'app ne lit rien de ton compte Discord.

Le numéro de l'application Discord est écrit à deux endroits : `APP_ID` dans `src-tauri/src/discord.rs`, et `discord-<numéro>` dans `src-tauri/tauri.conf.json`. Un essai vérifie qu'ils vont ensemble. Sans numéro, l'activité et son réglage n'existent pas.

## Lancer depuis les sources

Il faut Rust, et Node.js 22 ou plus récent pour compiler l'interface. Node n'est pas dans l'app livrée.

```bash
# Debian et Ubuntu
sudo apt install build-essential libwebkit2gtk-4.1-dev librsvg2-dev patchelf
# Arch et CachyOS
sudo pacman -S base-devel webkit2gtk-4.1 librsvg patchelf

npm install
npm run dev
```

| Commande | Effet |
|---|---|
| `npm run dev` | Lance l'app avec rechargement automatique |
| `npm test` | Tests des règles, côté interface et côté Rust |
| `npm run test:e2e` | Parcours complet contre un faux Janitor local. Demande un écran X (`xvfb-run`), `openssl`, `python3`, `dbus-run-session`, `gnome-keyring-daemon`, et le navigateur d'essai : `npx playwright-core install --only-shell chromium` |
| `npm run release` | Prépare une nouvelle version, proposée sur ce PC |
| `npm run publish` | La met en ligne pour tout le monde, avec son code |
| `npm run dist` | Crée seulement l'AppImage et le .deb |

### Où sont les choses

| Dossier | Contenu |
|---|---|
| `src/features/` | une page = un dossier : `discover`, `chats`, `characters`, `lorebooks`, `images`, `gallery`, `photocraft`, `notifications`, `settings` |
| `src/app/`, `src/components/`, `src/styles/` | démarrage et menu, éléments communs, styles |
| `src/platform/`, `src/lib/`, `src/rules/`, `src/shared/` | lien avec Rust, outils, règles pures testées, types |
| `src-tauri/` | l'app en Rust, et le projet Android |
| `resources/` | nouveautés de chaque version, images de la page, workflows |
| `scripts/`, `tests/`, `docs/` | fabrication et publication, essais, guide et architecture |
| `join/` | la page des invitations, servie par GitHub Pages |

### Fabriquer l'app Windows

Elle se fabrique depuis Linux, avec `mingw-w64-gcc` et la cible Rust `x86_64-pc-windows-gnu` : `npx tauri build --target x86_64-pc-windows-gnu --no-bundle`. Le fichier arrive dans `src-tauri/target/x86_64-pc-windows-gnu/release/`. Compilée à la main, une app ne cherche pas de mise à jour en ligne.

### Fabriquer l'APK

Il faut un JDK 21, le SDK Android 36 et le NDK. Sur ce PC, ils sont dans `~/Android`.

```bash
export JAVA_HOME=~/Android/jdk ANDROID_HOME=~/Android/Sdk NDK_HOME=~/Android/Sdk/ndk/28.2.13676358
npx tauri android build --apk --target aarch64
```

L'APK arrive dans `src-tauri/gen/android/app/build/outputs/apk/`. Une copie prête à installer est dans `src-tauri/target/release/bundle/apk/`.

**La clé de signature.** Android n'accepte une mise à jour que si elle est signée par la même clé que la version installée. Ses deux fichiers ne sont jamais dans Git :

| Fichier | Contenu |
|---|---|
| `~/Android/janitor-creator-studio.jks` | la clé |
| `src-tauri/gen/android/keystore.properties` | où elle est, et son mot de passe |

Garde une copie des deux hors de ce PC, par exemple dans ton gestionnaire de mots de passe. Si tu les perds, il faudra désinstaller l'app du téléphone (donc perdre ses données, sauf sauvegarde ZIP) avant d'installer une nouvelle version. Ne les donne à personne : avec eux, on peut fabriquer une fausse mise à jour.

## Affichage et bac à sable

L'app utilise WebKitGTK, le moteur d'affichage du système. Si l'affichage bugue (écran blanc, images qui clignotent), active « Compatibility mode » dans Settings > General, puis rouvre l’app. Ce mode est un peu plus lent. Laisse-le éteint si tout s’affiche bien.

Quand `bubblewrap` et `xdg-dbus-proxy` sont installés, les pages web tournent dans un bac à sable. Ce n'est pas le cas avec l'AppImage.

## Premier démarrage

1. **Connecte-toi.** « Sign in » ouvre la vraie page Janitor. Tu tapes tes identifiants et tu résous le captcha toi-même.
2. **C'est tout pour la lecture.** L'app fait ensuite elle-même les lectures du site, une par seconde : le Trending, tes bots, un de tes bots et ses Analytics, une recherche, ton profil et tes Scripts (le nom que Janitor donne aux lorebooks). Elle ne garde une lecture que si la vraie réponse contient les champs attendus. L'étape en cours s'affiche dans Notifications.

Ensuite l'app importe :

- tes bots, avec avatar, bio, tags et compteurs. Sur les cartes, le nombre à côté de la bulle est celui des messages, comme sur Janitor ; les chats sont dans l’infobulle. Un bot dont le créateur n'est pas toi n'entre jamais, et un bot importé qui n'est plus sur ton compte est retiré, sauf si tu as travaillé dessus ici. Une copie de la base est gardée avant, dans `cleanup/`, à côté de la base ;
- la fiche complète des bots importés (définition, chat name, tous les messages), une seule fois par bot ;
- les Analytics de tes bots publiés : pages vues, chats, taux de chat, messages par chatter, durée de session, favoris, quick skips, calculés comme sur le site ;
- ta Media Library, dossiers et sous-dossiers compris ;
- tes lorebooks, ton profil et le Trending.

L'analyse n'écrit rien et ne clique sur rien. Elle se relance au plus une fois par jour s'il manque une lecture, et à la première ouverture d'une version de l'app qui sait en lire davantage. La synchronisation a lieu à chaque lancement puis toutes les 6 heures. La Media Library est relue toutes les 12 heures. Ouvrir Characters relit tes bots si la dernière lecture a plus de 5 minutes. Settings > Advanced > Workers propose « Sync everything ».

Tu n'as aucune adresse d'API à régler. Quand une lecture manque ou ne répond plus comme avant, l'app la cherche de nouveau toute seule, au plus une fois par heure. « Analyse my account », dans Settings > Advanced > Workers, la relance tout de suite. Si Janitor a changé l'adresse d'une page, corrige-la dans Settings > Janitor account.

Les écritures n'ont rien à régler : l'app utilise les mêmes requêtes que le site.

À régler aussi selon tes besoins (tout est dans Settings : touche ton avatar) :

- **Chat** : la persona et le modèle de départ, la température, la longueur des réponses, le contexte et l'affichage mot à mot. Les quatre derniers sont enregistrés sur ton compte Janitor : ils valent aussi sur le site.
- **ComfyUI** : rien à régler si ComfyUI Desktop est installé sur ce PC. Ouvrir Studio → Create le démarre sans fenêtre s'il est fermé, et l'app l'arrête quand tu la quittes ; un ComfyUI ouvert par toi n'est jamais fermé. Le workflow de départ est « Bleh », refait d'après tes notes. Pour en ajouter un : Settings > ComfyUI > Import workflow, avec un fichier « Export (API) ». L'app trouve seule le prompt, le modèle, les LoRA et la taille.
- **ComfyUI depuis le téléphone** : sur le PC, Settings > ComfyUI > « Let my home network reach ComfyUI », puis recopie l'adresse affichée dans Settings > ComfyUI du téléphone. ComfyUI n'a pas de mot de passe : toute personne de ton Wi-Fi qui connaît l'adresse peut s'en servir. L'app ne l'ouvre qu'à l'adresse de ton réseau, jamais à `0.0.0.0`. Si le pare-feu bloque, la commande `ufw` affichée n'autorise que ton réseau. **Ne redirige jamais ce port sur ta box** : il serait alors sur Internet.
- **PixAI, avec ton compte et sans clé (Linux)** : dans Studio → Create, choisis « Engine : PixAI ». « Generate » ouvre la vraie page de PixAI dans l'app et y écrit ton prompt, le modèle, le format, la seed, les LoRA, et pour Haruka v2 et Hoshino v2 les steps et le CFG. Connecte-toi une fois, puis clique toi-même le bouton Generate de PixAI, entouré en rouge. Les images que tu télécharges sur cette page arrivent dans Studio. L'app choisit la vitesse gratuite : PixAI coche d'avance « High Priority », qui coûte 1000 crédits de plus. Ce qui n'a pas pu être écrit est dit en haut de la page. Settings > Online engines pour oublier ce compte.
- **PixAI avec une clé (abonnés payants, tous les appareils)** : ouvre PixAI, crée une clé API, copie-la, puis « Paste key ». Avec une clé, tout se passe dans l'app, et chaque image prend des crédits de ce compte. La clé reste dans le coffre du système ; elle se remplace ou s'enlève dans Settings > Online engines. Chaque ami utilise la sienne.
- **Tensor.Art, avec ton compte** : choisis « Engine : Tensor.Art », puis « Sign in with Tensor.Art ». Leur vraie page s'ouvre dans l'app ; connecte-toi, crée une clé d'accès, et l'app la prend dès qu'elle s'affiche. Sur Windows et Android, la page s'ouvre dans ton navigateur : copie la clé, puis « Paste key ». L'app oublie ta session Tensor.Art quand la page se ferme et ne garde que la clé, chiffrée. Elle sert à quatre modes (Text2Img, Img2Img, Edit, Video) avec les crédits de ton compte. Le prix s'affiche avant chaque demande ; s'il a augmenté, rien ne part sans ton accord. Les modèles qui affichent une famille (Illustrious, Anima…) prennent des LoRA, des étapes et un CFG ; Krea 2 Turbo aussi. Ceux qui affichent un prix (Krea 2 Quick, Wan…) sont tout prêts et n'ont pas ces réglages, sauf Qwen Edit et MiniMax H3. Pour un autre modèle ou une LoRA, colle son lien tensor.art dans la recherche.

## L'interface

L'interface est en anglais. Toute action se termine en trois clics au plus, à partir du menu ; ce qui est rangé dans le « ⋯ » d'une conversation ouverte, ou dans Workers, en demande quatre. Choisir dans une liste, écrire ou faire défiler ne compte pas.

Un seul menu, à gauche. Sous 900 px de large il passe en bas, et Characters et Studio se rangent sous un bouton « Create ». Sur un téléphone, « Create » ouvre directement le dernier onglet utilisé : Characters, Lorebooks, Images, Gallery ou PhotoCraft :

| Entrée | Onglets | Ce qu'on y fait |
|---|---|---|
| Discover | Explore, Creators, Liked | Trending, relu tout seul chaque minute ; les créateurs que Janitor te propose, avec leurs trois bots les plus joués ; tout le catalogue de Janitor (un nom, `#tag` ou `@creator`), page d'un bot et ses commentaires, profil d'un créateur, Follow, tes favoris, Export PNG, Start RP Chat |
| Chats | Chats, Personas | Tes conversations Janitor dans l'interface de l'app, avec le modèle de Janitor ou tes proxys ; tes personas |
| Characters | | Tes bots et leurs statistiques (liste « View ») |
| Studio | Lorebooks, Create, Gallery, PhotoCraft | Tes lorebooks et leur test, génération avec ComfyUI, PixAI ou Tensor.Art, Media Library de Janitor, éditeur d'images. Studio rouvre son dernier onglet |

Ctrl+N ouvre une nouvelle image, Ctrl+S garde une version du bot ouvert. Ton avatar ouvre Settings : à côté de tous les réglages, on y trouve Search (la loupe, ou Ctrl+K), Notifications, Following, et Log out dans « Janitor account ». Workers est dans « Advanced ».

Sur un téléphone, la recherche, les filtres et le « + » sont des icônes en haut ; les choix montent du bas de l'écran. Glisse un panneau vers le bas, touche à côté, ou appuie sur retour pour le fermer.

- **Chats** : ce sont les conversations de ton compte, les mêmes que sur Janitor. La réponse s'affiche mot à mot. Sous la dernière : les flèches entre les versions, Regenerate et Continue. Le crayon modifie un message ; un appui long (téléphone) ou le « ⋯ » au survol (PC) ouvre Copy, Edit et Delete. Le modèle se change sous le nom du bot, la persona sous la case d'écriture. Le « ⋯ » en haut réunit New chat, Conversations, Memory, Chat settings, Open on Janitor et Delete chat ; New chat et Delete sont aussi dans le « ⋯ » de chaque ligne de la liste. Au téléphone, Entrée va à la ligne et le menu du bas s'efface tant que la conversation est ouverte. Le brouillon est gardé, même si l'app se ferme. Un échec s'affiche sous le message, avec « Retry ». Les proxys proposés sont ceux enregistrés dans tes réglages Janitor : leur clé reste en mémoire vive et n'est jamais affichée ni écrite sur le disque. Certains bots refusent les proxys, l'app le dit alors sous la case d'écriture. Une seule réponse à la fois, comme sur le site.
- **Panneau du chat** (« ⋯ » > Chat settings ou Memory) : à côté de la conversation sur PC, où il se plie, en bas de l'écran au téléphone. **Settings** et **Customize** changent les réglages et l'apparence de tous tes chats, et le résultat se voit aussitôt. **Memory** est ce que le personnage relit avant chaque réponse : écris-le toi-même, ou « Auto summary » le fait écrire par le modèle de cette conversation, avec son coût habituel si c'est ton proxy. Il lit seulement ce qui n'est pas encore résumé. « Undo » rend l'ancien texte ; un résumé arrêté ou refusé ne change rien.
- **Photo et nom du bot dans un chat** : la photo s'ouvre dans une petite fenêtre qui se glisse, s'agrandit au coin, à la molette ou à deux doigts, et se ferme par sa croix ou Échap. Le nom ouvre un aperçu de sa description, avec un bouton vers sa page.
- **Cacher la liste des chats** (PC) : le bouton en haut de la liste la replie, celui à gauche du nom du bot la ramène. L'app s'en souvient.
- **Réglages du chat** (Settings > Replies, Instructions et Chat look) : les mêmes que sur Janitor. Prompt global, prefill, mots interdits, température, longueur des réponses, contexte, Top K, Top P, pénalités, défilement automatique, texte mot à mot, édition en couleurs, image de fond, police, taille et couleurs du texte. Ils sont enregistrés sur ton compte pendant que tu les changes : le site les reprend, et l'app reprend ceux du site. Chaque remise à zéro propose « Undo ».
- **Animations** (Settings > General) : Full, Light ou Off. Si ton appareil demande moins d'animations, l'app ne garde que des fondus.
- **Liked** : ce sont tes favoris Janitor. Un bot dont Janitor n'a pas encore pris le favori est gardé sur cet ordinateur.
- **Commentaires** : ils sont publics sur Janitor, sous ton nom. Sous tes propres bots, « ⋯ » permet d'épingler un commentaire et d'effacer celui de n'importe qui. On les trouve sur la page du bot dans Discover, et dans la fiche : Tools > Comments. Les GIF, stickers et emojis de Janitor s'affichent ; avec « réduire les animations », un GIF attend que tu le touches.
- **Open on Janitor** : ouvre la même conversation sur la vraie page, dans l'app, si quelque chose manque ici.
- **Fiche d'un bot** : une seule page, avec l'aperçu de la carte à côté. La liste « Tools » ouvre les images, l'export, les statistiques, les chiffres des tags, les commentaires et la planification. La liste « Version » ramène une ancienne version. Tout s'enregistre sur ton ordinateur pendant que tu écris.
- **Tester un bot** : « Test » en haut de la fiche, ou « Test in a chat » dans le « ⋯ » de sa carte, ouvre une vraie conversation avec lui. Elle utilise la version enregistrée sur Janitor : enregistre d'abord tes changements. Un bot pas encore en ligne y est d'abord créé en privé : tu cliques toi-même sur « Create Character », puis le chat s'ouvre. Si tu fermes cette fenêtre, rien n'est créé.
- **Bio** : elle s'écrit comme sur Janitor, telle que les gens la verront. La barre donne le style du texte (paragraphe, titres), gras, italique, souligné, surligneur, couleur, image, lien et alignement. **HTML** montre le code de la même bio, à modifier à la main ; un deuxième clic revient au texte. Le bouton image ne propose que ta Gallery, le dossier du personnage d'abord ; pour une nouvelle image, ajoute-la dans Studio > Gallery. Un dossier perso n'est jamais proposé.
- **Publish / Save** : envoie sur Janitor tout ce qui a changé. Le style est libre : l'app ne fait aucune remarque dessus. S'il manque un champ que Janitor exige, la page y va directement. Un âge sous 18 ans ou une image du dossier perso bloquent toujours. L'app envoie d'abord les images et l'avatar, remplit la page de Janitor sans la montrer, puis ouvre une petite fenêtre avec son bouton déjà sélectionné. **Tu appuies sur Entrée, ou tu cliques** : Janitor y vérifie que tu es humain, et l'app ne touche jamais à ce contrôle. Si seuls la visibilité, le proxy, la définition visible ou les lorebooks changent, tout part directement.
- **Lorebooks** (Studio) : à gauche les entrées, la plus influente en haut ; au milieu celle qui est ouverte ; à droite le test. On déplace une entrée par sa poignée (appui long au téléphone). Une entrée montre son nom, « Always on », ses mots-clés et son texte ; le reste est sous « More options ». Tes changements d'entrées s'enregistrent ici tout seuls et ne partent qu'avec **Publish**, une version par envoi. « Published v… » liste les versions : en choisir une la remet en brouillon. Les réglages et les personnages (« ⋯ »), eux, changent tout de suite sur Janitor. Si le lorebook a bougé sur le site entre-temps, rien n'est envoyé : l'app propose de réunir les deux versions.
- **Tester un lorebook** : écris une phrase, les entrées qu'elle réveille s'allument aussitôt, avec la raison et les tokens ajoutés ; « Why not » dit pourquoi les autres restent éteintes. Send ajoute la phrase à l'essai, comme un message. « Chat with… » ouvre une vraie conversation avec un personnage relié, écrite par le modèle de Janitor : elle lit la version publiée du lorebook. Un script écrit en code (« Advanced ») ne s'essaie que sur Janitor.
- **Importer dans un lorebook** : JSON de Janitor, SillyTavern ou Chub, ou un fichier .txt ou .md (chaque titre fait une entrée, une ligne « Keys: … » donne ses mots-clés). Par le « ⋯ », ou en déposant le fichier sur la page ; déposé sur la liste, il commence un nouveau lorebook. Un aperçu s'affiche avant d'ajouter quoi que ce soit.
- **Create** : les réglages à gauche, le prompt en haut, les images dessous (au téléphone, les réglages s'ouvrent par le bas). Ctrl+Entrée génère ; tu peux continuer d'ajouter des images pendant que d'autres se font. Taper `<` propose tes LoRA, Ctrl+↑ et Ctrl+↓ changent le poids du mot sélectionné. « Quality tags » ajoute tes tags fixes devant chaque prompt. « Paste data » remplit les réglages depuis un texte ou un PNG de ComfyUI et dit ce qu'il n'a pas reconnu.
- **Create en ligne (PixAI, Tensor.Art)** : chaque moteur garde ses réglages, et ton prompt te suit de l'un à l'autre. L'app ne change jamais de moteur toute seule. Chez PixAI, quatre images partent en une demande ; sinon, une par une. Une image envoyée est payée et ne s'annule plus ; « Cancel » retire celles qui ne sont pas parties. Si la connexion tombe pendant l'envoi, l'app ne redemande rien d'elle-même : elle te dit de vérifier tes crédits avant « Retry ». Une image payée est récupérée même si l'app a été fermée entre-temps.
- **Résultats de Create** : tout le dossier output de ComfyUI, relu chaque minute, avec les images de l'app. Les dossiers « perso » restent cachés tant que tu ne les demandes pas dans « Filter », et leurs images ne peuvent être ni copiées, ni envoyées, ni retouchées. « Reuse » remet tous les réglages ; tes anciennes images ne disent pas leur modèle ni leurs LoRA, l'app garde alors les tiens. « Delete » met le fichier à la corbeille du système après les 10 secondes d'Undo. Cancel n'arrête que l'image en cours. Si l'app se ferme en plein travail, les images reviennent à la réouverture.
- **PhotoCraft** : un éditeur par calques. « Name poster », « Framed » et « Glow cutout » font une affiche entière à partir d'une seule image ; tout y reste modifiable. « Edit » (Create, images d'un personnage, Gallery) ouvre une image directement. Chaque création s'enregistre seule ; **Save to character** la range dans les images du bot, « ⋯ » la télécharge en PNG. Rien n'est envoyé sur Janitor. Glisser ou coller une image l'ajoute. Raccourcis : Ctrl+Z, Ctrl+Maj+Z, Ctrl+D, Suppr, flèches ; Alt désactive l'aimantation.
- **Remove background, Blur background, Redraw** (PC seulement) : faits par ton ComfyUI. Ouvrir PhotoCraft ne télécharge rien. Le premier détourage va chercher son modèle (885 Mo, une seule fois) dans le dossier `models/background_removal` de ComfyUI ; un second (625 Mo), qui affine les bords, arrive ensuite en arrière-plan. Un téléchargement coupé reprend où il en était. Le premier « Redraw » d'un visage, d'yeux ou de mains télécharge 45 Mo pour chacun, dans le dossier de l'app. « Redraw » trouve la zone, ou prend celle que tu peins, et la redessine avec ton workflow. Les pinceaux Erase, Restore et Blur corrigent à la main, « Original » revient au départ.
- **Upscale 2× ou 4×** (PC seulement) : choisis une image dans PhotoCraft. Elle grandit avec son détourage et son original, sans bouger sur la toile. Si elle remplit la création, le fichier enregistré ou téléchargé grandit aussi (832 × 1216 devient 3328 × 4864 en 4×). Le modèle, Real-ESRGAN Anime (18 Mo, une seule fois), va dans `models/upscale_models` de ComfyUI. Limite : 8192 px de côté et 26 millions de pixels ; au-delà le bouton est grisé. Pour revenir à une taille normale : clique à côté de l'image, puis « Format ».
- **Avant / après** : après un Upscale, une barre à glisser sur l'image compare les deux versions. Le même bouton existe dans « Adjust ».
- **Adjust** : « Auto-adjust » règle la lumière en un clic ; Temperature, Tint, Brightness, Contrast, Highlights, Shadows, Whites et Blacks se retouchent ensuite un par un (double-clic : retour à zéro). **Glow** donne un néon : cœur clair, halo coloré.
- **Tes polices** : dans PhotoCraft, choisis un texte puis « Add my fonts ». Fichiers ttf, otf, woff, ou un design Canva exporté en PowerPoint : ses polices en sont tirées. Elles restent dans l'app, sur ton appareil. Les modèles prennent Fatimi, Amsterdam Four et New Romantics si tu les as ajoutées, sinon des polices libres proches.
- **Placement, Position et Depth d'une entrée** : Janitor n'écrit ces réglages qu'une fois utilisés, et l'app ne devine pas leur nom. Tant qu'ils sont grisés, règle-les une fois sur une entrée depuis la « Script page », puis ouvre ce lorebook dans l'app : elle les reconnaît, et ils marchent partout ensuite.
- **Supprimer** : l'élément disparaît tout de suite et « Undo » reste affiché 10 secondes. La suppression réelle, y compris sur Janitor, part ensuite. Fermer l'app pendant ces 10 secondes l'annule.
- **Strip Maker** (« ⋯ » d'une carte) : assemble les images du bot en une seule, enregistrée dans sa galerie.
- **Gallery** : dossiers, recherche, sélection, glisser une image sur un dossier. Janitor modère chaque image, ce qui prend quelques secondes. Les images d'un dossier « perso » sont refusées.
- **Créateurs** : l'onglet Creators de Discover montre ceux que Janitor te propose d'après tes abonnements. La liste change une fois par jour ; l'app la garde quatre heures, et au téléphone tirer la page vers le bas la relit. Follow agit tout de suite sur ton compte. La photo ou le nom ouvre la page du créateur, une image ouvre le bot. Un `@nom` sous une carte ou dans la recherche mène au même endroit. Si un créateur a décoré sa page sur Janitor (couleurs, images, polices, mise en page), l'app l'affiche telle quelle ; sinon, tu vois son profil dans l'interface de l'app. Ses images et ses polices viennent des sites qu'il a choisis, comme sur Janitor. Un lien vers un autre site est copié au lieu d'être ouvert.
- **Cartes des bots** : les mêmes partout, avec le titre sur deux lignes au plus (en entier au survol). Un tag comme Christmas, Halloween ou 2025 change leur décor ; la liste est dans `src/components/cardThemes.ts`, un bloc par thème.
- **Dossiers de lorebooks** : « New folder » en crée un. Range un lorebook par son « ⋯ » ou en le glissant sur le dossier. Les dossiers n'existent que dans l'app, sur cet appareil : Janitor n'en sait rien. Supprimer un dossier garde ses lorebooks.
- **Images dans un texte** : `![](adresse)` s'affiche en image dans les conversations, les pages de bots et de créateurs, et sous les champs d'une fiche.
- **Musique** : le badge ♪ apparaît quand le bot a un morceau SoundCloud. Le lecteur se charge quand tu ouvres le bot et ne démarre jamais seul.
- **Export PNG** : la carte contient ce que Janitor montre à tous. La définition n'y est que si son créateur l'a rendue visible.

Les fichiers téléchargés vont dans ton dossier Téléchargements. Chaque envoi va au Journal, dans Settings > Advanced > Workers. À la première erreur, l'app s'arrête et te dit pourquoi. Si tu fermes la fenêtre Janitor sans cliquer, rien n'est enregistré et tu peux recommencer.

## Ce que l'app ne fait pas

- Elle ne résout et ne contourne aucun captcha.
- Elle n'écrit rien sur ton compte sans un clic de ta part. Seuls les personas et les réglages du chat s'enregistrent pendant que tu les modifies.
- Elle ne clique jamais sur « Create Character » ni « Update Character » dans la page de Janitor : elle remplit le formulaire, tu vérifies et tu cliques.
- Elle ne met jamais le dossier `perso/` dans une bio ni dans un export de bot. Il figure en revanche dans la sauvegarde complète, qui est privée.

## Si Janitor bloque

Sur un 403, un 429 ou un challenge Cloudflare, l'app vide sa file, s'arrête et affiche la fenêtre Janitor. Règle la vérification, puis clique sur « Resume ». Elle ne réessaie jamais toute seule.

Cloudflare peut refuser la fenêtre de l'app même quand ton navigateur habituel passe. Dans ce cas :

- pour la bio et la fiche, utilise les boutons de copie de Tools > Copy and export ;
- pour les stats, le Trending et les tags, saisis les valeurs à la main.

Si l'analyse automatique s'arrête sur une vérification, règle-la, clique sur « Resume », puis relance l'analyse dans Settings > Advanced > Workers.

## Tes données

Sur Android, tout est dans l'espace privé de l'app : la désinstaller efface tout. Fais une sauvegarde avant. Sous Linux :

| Quoi | Où |
|---|---|
| Base SQLite | `~/.local/share/app.janitorcreator.studio/studio.db` |
| Images | `~/.local/share/app.janitorcreator.studio/bots/<bot>/public` et `perso`, ou le dossier choisi dans Settings > Backup |
| Session, mots de passe et clés | dans le trousseau du système, jamais dans un fichier ni dans une sauvegarde |

Settings > Backup permet de tout sauvegarder dans un ZIP et de le restaurer. La restauration garde l'état précédent à côté, sous un nom daté. Après une restauration sur une autre machine, saisis tes secrets à nouveau.

L'architecture, le schéma SQLite et l'API sont décrits dans [ARCHITECTURE.md](ARCHITECTURE.md).
