<div align="center">

<img src="./resources/page/banner.webp" alt="Evanitor on a computer and on a phone" width="100%" />

# Evanitor

**One app to write, test, publish and follow your Janitor AI characters.**<br />
Windows, Android and Linux. Free and open source, no ads, no tracking.

<p>
  <a href="https://github.com/AnonReifr/Evanitor/releases/latest"><img src="https://img.shields.io/github/v/release/AnonReifr/Evanitor?label=Latest&style=for-the-badge&color=f2645a&labelColor=12141f" alt="Latest version" /></a>
  <a href="https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.exe"><img src="https://img.shields.io/badge/Windows-Download-f5f2f7?style=for-the-badge&labelColor=12141f" alt="Download for Windows" /></a>
  <a href="https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.apk"><img src="https://img.shields.io/badge/Android-Download-f5f2f7?style=for-the-badge&labelColor=12141f&logo=android&logoColor=white" alt="Download for Android" /></a>
  <a href="#download"><img src="https://img.shields.io/badge/Linux-Download-f5f2f7?style=for-the-badge&labelColor=12141f&logo=linux&logoColor=white" alt="Download for Linux" /></a>
</p>

**[Download](#download)** · **[What it does](#what-it-does)** · **[Get started](#get-started)** · **[Your data](#your-data)** · **[Problems?](#problems)** · **[Source code](#source-code)**

*Called Janitor Creator Studio until version 0.16.*

</div>

---

Making a character usually means a tab for the form, a tab for the lorebook, an image editor, a folder of prompts, and a page to refresh for the numbers. **Evanitor puts all of it in one window**, connected to your own Janitor account.

## Download

| Your device | File | Needs |
|---|---|---|
| **Windows** | [Evanitor.exe](https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.exe) | Windows 10 or 11, 64-bit |
| **Android** | [Evanitor.apk](https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.apk) | Android 10 or newer, arm64 |
| **Debian, Ubuntu, Mint** | [Evanitor.deb](https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.deb) | Ubuntu 22.04, Mint 21, Debian 12, or newer |
| **Other Linux** (Fedora, Arch…) | [Evanitor.AppImage](https://github.com/AnonReifr/Evanitor/releases/latest/download/Evanitor.AppImage) | A system from 2022 or later |

## What it does

### Write the whole character on one page

Title, bio, personality, scenario, first messages and tags, with a live preview of the card and the token count. Everything saves as you type, and old versions can be brought back. **Publish** sends what changed to Janitor.

<img src="./resources/page/editor.webp" alt="The character page, with a preview of its card" width="100%" />

### Chat like on Janitor, without the clutter

Your real conversations, in a clean reading view: replies appear word by word, and you can edit, regenerate, continue, or switch persona and model. They are the same chats as on the site.

<img src="./resources/page/chat.webp" alt="A conversation" width="100%" />

### See which lorebook entries wake up

Type a sentence: the entries it activates light up at once, with the reason and the tokens they add. **Why not** explains the others. Import from Janitor, SillyTavern, Chub, or a plain text file.

<img src="./resources/page/lorebook.webp" alt="A lorebook and its test" width="100%" />

### Make the images too

**Create** drives your own ComfyUI without its nodes, or PixAI and Tensor.Art with your account there. **PhotoCraft** is a layer editor made for character art: posters, neon text, filters, your own fonts. Background removal, redraw and upscale run on your computer, through ComfyUI.

<img src="./resources/page/photocraft.webp" alt="A poster in PhotoCraft" width="100%" />

### Know what works

Chats, messages, page views, chat rate and session length for each character, over time, side by side.

<img src="./resources/page/stats.webp" alt="Statistics of three characters" width="100%" />

### And on your phone

The same app, laid out for a small screen. Only background removal, redraw and upscale need a computer.

<img src="./resources/page/phone.webp" alt="Discover, a chat, My Characters and PhotoCraft on a phone" width="100%" />

**Also inside**

- **Discover**: Trending, creators picked for you, search by name, `#tag` or `@creator`, creators’ own pages, comments with their GIFs and stickers.
- **Create with a friend**: send a link, or invite them from Discord, then write the same character or lorebook at the same time, or each on your own time. Pass each other prompts with their settings, too. Only the owner can publish.
- **Gallery**: your Janitor Media Library, with its folders.
- **Backup**: one ZIP with everything, which opens on any of your devices.

<sub>The screenshots show the real app with made-up characters and numbers.</sub>

## Get started

1. **Install it.**
   - **Windows**: nothing to install. Put the file in a folder of your own, such as Documents, and open it.
   - **Android**: open the file on your phone, and allow your browser to install apps when Android asks.
   - **Debian, Ubuntu, Mint**: `sudo apt install ./Evanitor.deb`
   - **Other Linux**: `chmod +x Evanitor.AppImage`, then open it.
2. **Sign in** on the real Janitor page, inside the app.
3. **Wait a minute.** Your characters, chats, lorebooks, images and numbers arrive by themselves.

## Your data

- **It stays on your device.** There is no Evanitor account and no Evanitor server.
- **Your Janitor session and your keys** are encrypted by your system’s own vault.
- **The app talks only to what you use**: Janitor, this page for updates, and the services you choose yourself (ComfyUI, PixAI, Tensor.Art, SoundCloud on bots that have music, a proxy from your Janitor settings). What you share with a friend goes through public relays that can’t read it: some pass it on live, others keep it for up to 60 days for when your friend isn’t there.
- **Discord, if it is open on your computer**, shows your friends what you are doing, with the character’s name. While you share a character, Discord also carries the invitation. Turn it off in Settings → General.
- **It never solves or bypasses a captcha.** When Janitor wants to check that you are human, you do it yourself.
- **You press the final button.** To create or update a character, Janitor’s own page opens filled in, and the last click is yours.

On Windows, the data is in `%APPDATA%\app.janitorcreator.studio`, not next to the .exe. On Android, uninstalling the app erases it: make a backup first.

## Updates

Once a day at most, the app looks at this page. When there is a new version, it shows what’s new and an **Update** button. **Nothing is downloaded or installed until you press it**, and your data stays. You can also look yourself in **Settings → About and updates**. The .deb package brings you back here to download the new one.

## Problems?

<details>
<summary><b>Windows says “Windows protected your PC”</b></summary>

The app isn’t signed with a paid certificate. Click **More info**, then **Run anyway**. It asks only once.
</details>

<details>
<summary><b>Linux says “GLIBC not found”</b></summary>

This came from versions before 0.17. Download the app again. Never upgrade glibc by hand: it can break your system.
</details>

<details>
<summary><b>I sign in to Janitor with Google, and the phone refuses</b></summary>

Google blocks its sign-in inside apps. On Janitor’s page, choose email, then **Forgot password?** to set a password, and sign in with it. Google keeps working everywhere else.
</details>

<details>
<summary><b>My Samsung blocks the installation</b></summary>

Turn off **Auto Blocker** in Settings → Security and privacy while you install, then turn it back on.
</details>

<details>
<summary><b>The screen flickers or stays white on Linux</b></summary>

Turn on **Compatibility mode** in Settings → General, then reopen the app.
</details>

## Source code

The engine is written in Rust with [Tauri 2](https://tauri.app), the interface in TypeScript with React. You need Rust, Node.js 22 or newer, and Tauri’s [system packages](https://tauri.app/start/prerequisites/).

```bash
git clone https://github.com/AnonReifr/Evanitor.git
cd Evanitor
npm install
npm run dev
```

`npm test` checks the rules on both sides, and `npm run dist` builds the Linux packages. An app you build yourself doesn’t look for updates online.

The comments and the documents are in French: [the guide](./docs/GUIDE.md) covers every feature, the tests and the Windows and Android builds, and [the architecture](./docs/ARCHITECTURE.md) explains how it works inside.

## Licence

Evanitor’s code is under the [GNU GPL, version 3](./LICENSE): you can use it, change it and share it, as long as the versions you share stay open source under the same licence. The icon and the pictures are not covered. Microsoft’s WebView2 loader keeps [its own licence](./src-tauri/windows/WebView2Loader.LICENSE.txt).

---

<div align="center">
<sub>A personal project, not made by or affiliated with Janitor AI.</sub>
</div>
