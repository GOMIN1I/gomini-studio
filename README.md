<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/img/logo-light.svg">
    <img src="docs/img/logo-dark.svg" alt="GOMINI" width="480">
  </picture>
</p>

<h1 align="center">GOMINI STUDIO</h1>

<p align="center">
  Pages, calendar, money and people in one app for Mac and iPhone.<br>
  It reads plain words, looks the way you want and keeps your data on your own device.
</p>

<p align="center">
  <a href="https://gomin1i.github.io/gomini-studio/"><b>Website with live demos</b></a> ·
  <a href="https://github.com/GOMIN1I/gomini-studio/releases/latest"><b>Download for Mac</b></a> ·
  <a href="#run-it-from-source"><b>Run it from source</b></a>
</p>

![Home: today, this month's money, audience and the main project](docs/img/home.webp)

## Type it the way you'd say it

Press ⌘J anywhere and write “call with Anna tomorrow at 3 pm”, “coffee $4” or “idea: a film about a night bakery”. Each line goes to the calendar, tasks, money or the vault, and you see where before you save. Dates, times and sums work in all eight languages of the app.

![The Line catches three things at once](docs/img/line.webp)

## What's inside

| | |
|---|---|
| **Editor** | Type `/` for headings, checklists, tables, code, images, video, audio, files, sub-pages and databases inside a page. |
| **Databases** | Table, board, gallery, list, calendar, timeline, year map, charts, summary and poster. Filters, sorting, your own properties and relations. |
| **Calendar** | Day, week, month, reminders and a widget for the iPhone home screen. Follows the device's time zone, or one you pin. |
| **Money** | Income, expenses, balance, categories and regular payments. |
| **Studio** | Followers and views for your channels, growth by day, publishing rhythm. |
| **Style** | Each page has its own accent, paper, ink, wallpaper and fonts: 15 built in, plus your own files. |
| **People** | Profiles with a showcase, private chats, groups, and editing one page together. |
| **AI agents** | 16 tools over MCP for Claude, Codex, Cursor and others. |

![Calendar for the week](docs/img/calendar.webp)

**Languages:** English, Русский, Українська, Español, Deutsch, Français, 简体中文, 日本語.

## Files

| | Opens | Saves |
|---|---|---|
| Documents | Word, PowerPoint, OpenDocument text, Markdown, HTML, Notion archives | Word, PowerPoint, Markdown, HTML, PDF |
| Tables | Excel, OpenDocument sheets, CSV, TSV | Excel, CSV |
| Calendars | .ics | .ics |

Any other file, including PDF and the old .doc, .xls and .ppt, is kept on the page as an attachment.

## Install on a Mac

macOS 14 or later.

1. Download the DMG from [Releases](https://github.com/GOMIN1I/gomini-studio/releases/latest) and drag GOMINI Studio to Applications.
2. Open it. The app is not notarized by Apple, so macOS stops the first launch. Go to **System Settings → Privacy & Security** and press **Open Anyway**.

## Install on an iPhone

iOS 17 or later. There is no App Store version, so you build it yourself with Xcode: run `npm ci` and `npm run build`, open `apple/GominiStudio.xcodeproj`, choose your team in Signing & Capabilities and press Run. With a free Apple account the app has to be installed again every seven days; the data stays.

Mac and iPhone sync over Wi-Fi: enter the code from the Mac's sidebar on the phone. Syncing happens when you open the app or press the button. If both changed the same page, the newer edit wins.

## Run it from source

You need [Node.js](https://nodejs.org) 24 or later.

```bash
npm ci
```
```bash
npm run build
```
```bash
npm start
```

The studio opens at http://127.0.0.1:4745. On a Mac you can double-click `GOMINI Studio.command` instead.

To build the Mac app, run the command below. It appears in `apple/build`.

```bash
./apple/build-mac.sh
```

## People, chats and the hub

![A private chat with a call card and a shared page](docs/img/chat.webp)

Accounts, chats and editing together go through GOMINI Hub, a small separate server. **There is no public hub**: you or a friend run one. Everything else works without it.

- **A message becomes a plan.** “Tomorrow at 3 pm call” arrives as a card your friend can add to their own calendar, in their own time zone.
- **Common time.** Two calendars find an hour that suits both. Only busy stretches are compared, never event names.
- **Capsules** open on the day you choose. **One-time notes** are erased after reading.

```bash
npm run hub
```

It opens at http://127.0.0.1:4750. For friends on the internet, put it behind a reverse proxy with HTTPS and set `GOMINI_HUB_PROXY=1`.

| Variable | Meaning |
|---|---|
| `GOMINI_HUB_PORT`, `GOMINI_HUB_HOST` | port and address, 4750 and 127.0.0.1 by default |
| `GOMINI_HUB_DATA` | data folder, `hub-data` by default |
| `GOMINI_HUB_INVITE` | a code people need to create an account |
| `GOMINI_HUB_QUOTA_MB` | space for files per person, 300 by default |

`VITE_HUB_URL` during `npm run build` sets the default hub address for your own build. `node hub/server.mjs reports` shows complaints.

### What the hub can and can't see

- **Encrypted on your device:** messages, group names, files and pages you send or edit together (ECDH P-256, HKDF, AES-256-GCM). Your password is never sent.
- **Visible to the hub:** usernames, profiles, showcase pages, friend lists, who writes to whom and when, file sizes, capsule dates.
- **Missing:** forward secrecy. Someone who gets your password can read stored messages. The encryption has had no independent audit.

## AI agents

Settings → AI agents has a ready command. From source, for Claude Code:

```bash
claude mcp add --scope user gomini-studio -- node "$PWD/mcp/server.mjs"
```

## Channel statistics

| Platform | What it needs |
|---|---|
| YouTube | a free YouTube Data API v3 key in Settings |
| Telegram | a link to a public channel |
| TikTok | a link to a profile; the page is not always available |
| Instagram | numbers typed in by hand |

## Where your data lives

- Mac app: `~/Library/Application Support/GOMINI Studio`
- Node: the `data` folder next to the code, or the path in `GOMINI_DATA`

To make a copy, close the studio and copy that folder. The studio goes online only for statistics, embedded videos and posts, and your GOMINI Hub if you use one.

`Dockerfile` and `render.yaml` run the studio and MCP on your own server. They need `GOMINI_MCP_KEY`, at least 32 characters (`openssl rand -hex 32`), and a private repository for data in `GOMINI_DATA_REPO`.

## Development

`web` interface, `server` Node server, `hub` accounts and chats, `apple` Swift app, `mcp` tools for agents, `shared` common code, `site` the website.

```bash
npm test
```
```bash
npm run site
```

Built-in fonts are under the SIL Open Font License 1.1. Credits for the film on the website are on [its own page](https://gomin1i.github.io/gomini-studio/film-credits.html).
