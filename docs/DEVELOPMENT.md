# Development

You need Node.js 22.12 or newer, and PostgreSQL. Voice also needs LiveKit. Docker can provide both:

```bash
docker compose -f deploy/docker-compose.dev.yml up -d
cp server/.env.example server/.env      # on Windows: copy server\.env.example server\.env
npm install
npm run db:generate
npm run dev -- --second                 # backend plus two app windows, each with its own account
```

In each window choose **Join a friend** and enter `http://localhost:4000`. Leave off `-- --second` for a single window. Without email set up, verification codes are printed in the backend's log.

## Checks

```bash
npm run typecheck
npm test                 # backend against a real database, plus desktop logic
npm run build -w desktop && npm run test:e2e
```

The backend tests erase the database in `TEST_DATABASE_URL` (default `voxora_test` on localhost), so create it first and never point it at real data. They also need LiveKit running on port 7880.

`test:e2e` opens two copies of the real app as two people. It covers friends, invites, messages, uploads, voice, webcam, screen sharing, calls, moderation and every settings page. On Linux without a display, run it through `xvfb-run`.

## Building the Windows app

On Windows:

```powershell
npm install
npm run dist:win
```

This also runs `host:files`, which downloads PostgreSQL and LiveKit for **Host on this PC** and checks them.

`desktop/release` then holds `Voxora-Setup.exe`, `Voxora-Portable.exe` and `latest.yml`. Change the version in `desktop/package.json` before each release. To change the logo, edit `desktop/build/logo.svg` and run `node scripts/icons.mjs` in `desktop`.

## Publishing updates

Installed copies check GitHub releases at the address under `publish` in `desktop/electron-builder.yml`. It's set to `kirby2xx/voxora`.

1. Raise the version in `desktop/package.json`.
2. Push a tag such as `v1.0.1`. The workflow in `.github/workflows/release.yml` builds on Windows and attaches the files to a release.

To do it by hand, create a release and upload `Voxora-Setup.exe`, `Voxora-Setup.exe.blockmap` and `latest.yml` together. The repository must be public for updates to work without a token.

Each download is checked against the SHA-512 in `latest.yml`. Until the app is **code signed**, Windows SmartScreen warns on first run, and the updater can't check the publisher. With a certificate, set `CSC_LINK` and `CSC_KEY_PASSWORD` as repository secrets.

## Changing the database

Edit `server/prisma/schema.prisma`, then run `npm run db:migrate:new -w server -- --name what_changed`. The backend applies new migrations when it starts.

## Where to add things

- **An API action:** a route in `server/src/routes`. Check access with `need()` or `channel()` from `services/access.ts`, and validate the body with `parse()`.
- **A live event:** add it to `packages/shared/src/types.ts`, emit it from the backend, and handle it in `desktop/src/lib/socket.ts`.
- **A permission:** one entry in `packages/shared/src/permissions.ts`. The role editor picks it up.
- **A setting:** interface settings go in `desktop/src/state/prefs.ts`, and Windows settings in `desktop/electron/store.ts`.
- **Something Windows-only:** declare it in `desktop/electron/api.ts`, expose it in `preload.ts`, and handle and validate it in `main.ts`.
