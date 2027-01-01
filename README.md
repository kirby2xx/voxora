# Voxora

A voice, video and text app for gamers and private groups, running on a server you own. Windows desktop app, self-hosted backend, no subscription tiers, no ads, no AI features.

![Voxora chat](docs/images/chat.png)

## Get started

1. **Host a server.** One person in the group does this once. Follow [docs/HOSTING.md](docs/HOSTING.md). It takes Docker and about ten minutes. Then put its address in [`server.json`](server.json), once, so every copy of the app finds it.
2. **Install the app.** Run `Voxora-Setup.exe`, or use `Voxora-Portable.exe` without installing.
3. **Sign up.** The app opens straight to sign-in. Create an account and send your friends an invite link.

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
