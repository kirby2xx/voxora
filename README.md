# Voxora

A voice, video and text app for gamers and private groups, running on a server you own. Windows desktop app, self-hosted backend, no subscription tiers, no ads, no AI features.

![Voxora chat](docs/images/chat.png)

## Get started

**To host for your friends**

1. Install `Voxora-Setup.exe` from the [latest release](https://github.com/kirby2xx/voxora/releases/latest).
2. Choose **Host on this PC** and create your account.
3. For friends outside your home, install [Tailscale](https://tailscale.com/download) (free) and [share your PC](https://tailscale.com/kb/1084/sharing) with them.
4. Create a server, choose **Invite people** and send them the link. Coming from Discord? Press **+**, then **Import from Discord**, and paste your server's template link.

**To join a friend**

Install Voxora, and Tailscale if your friend uses it. Choose **Join a friend** and paste their link.

Hosting on your PC works while Voxora is open or in the tray. For a server that's always on, see [docs/HOSTING.md](docs/HOSTING.md).

The first account created on a server becomes its admin.

## What's here

| Folder | What it is |
| --- | --- |
| `desktop/electron` | Windows shell: window, tray, global keys, screen capture, game detection, overlay, updates |
| `desktop/src` | The interface: React, TypeScript, Tailwind |
| `server/src` | Backend: Express, Socket.IO, Prisma, LiveKit |
| `server/prisma` | Database schema and migrations |
| `packages/shared` | Types, limits and the permission rules used by both sides |
| `deploy` | Docker Compose, HTTPS, setup scripts, backup and restore |

## Documents

- [Hosting a server](docs/HOSTING.md): home, VPS, domain, HTTPS, email, backups, updates
- [Development](docs/DEVELOPMENT.md): running it locally, tests, building the installer, publishing updates
- [Feature status](docs/FEATURES.md): what is tested, what still needs checking on Windows, what isn't included
- [Privacy and security](docs/PRIVACY.md): what a server stores and how it is protected
