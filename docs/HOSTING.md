# Hosting a Voxora server

Everyone connects to one server. Pick where it runs.

| Option | Good for | Setup |
| --- | --- | --- |
| **Host on this PC**, built into the app | A few friends | One click |
| **A VPS with a domain** | Always on, friends join from anywhere, automatic HTTPS | This guide |
| **Docker on your own PC** | People who prefer managing it themselves | This guide |

Don't open a server without HTTPS to the internet. Passwords and messages could be read on the way.

## Host on this PC

Choose **Host on this PC** on the sign-in screen. Voxora starts its own database, voice service and server, and starts them again each time it opens. Manage it under Settings > Host on this PC.

- **Friends at home** can use your invite links straight away.
- **Friends elsewhere** need [Tailscale](https://tailscale.com/download). Install it on your PC, [share the PC](https://tailscale.com/kb/1084/sharing) with them, and have them install it too. It also encrypts the connection. Invite links use your Tailscale address once it's on, so create a new link after installing it.
- **Windows Firewall** asks the first time. Allow it, or friends can't connect.
- **Back up** by quitting Voxora from the tray and copying the folder that Settings > Host on this PC > Open folder shows. Its secrets are encrypted for your Windows account, so a copy only opens on the same Windows account.
- Don't forward ports 4000, 7880, 7881 or 7882 on your router. Traffic wouldn't be encrypted.

Email codes and GIF search aren't available this way. Use Docker for those.

## On a VPS with a domain

You need a Linux VPS with at least 2 GB of memory, and a domain or subdomain.

1. Point a DNS **A record** for your domain (for example `chat.example.com`) at the VPS's IP address.
2. Open these ports in the VPS provider's firewall:

   | Port | Used for |
   | --- | --- |
   | 80 and 443 TCP | Website certificate and the app |
   | 7881 TCP, 7882 UDP | Voice, video and screen sharing |

3. Install Docker using [Docker's instructions](https://docs.docker.com/engine/install/).
4. Copy this project to the VPS, then run:

   ```bash
   cd voxora/deploy
   ./setup.sh
   docker compose up -d --build
   ```

   Enter your domain when asked. The certificate is fetched and renewed automatically.
5. Put `https://` and your domain in `server.json` ([see below](#point-the-app-at-your-server)), then open Voxora and sign up. **Create your own account first**, because the first account becomes the admin.

Check it's healthy at `https://chat.example.com/health/ready`.

## Docker on your own Windows PC

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
2. For friends outside your home, install [Tailscale](https://tailscale.com/) on both PCs and share your PC with them. Your Tailscale address starts with `100.`.
3. In PowerShell:

   ```powershell
   cd voxora\deploy
   powershell -ExecutionPolicy Bypass -File setup.ps1
   docker compose up -d --build
   ```

   Leave the domain empty. For the IP address, enter your Tailscale address, or your home network address if everyone is in the house.
4. If Windows Firewall asks, allow Docker. The ports are 4000, 7880 and 7881 TCP, and 7882 UDP.
5. Put `http://YOUR-ADDRESS:4000` in `server.json` ([see below](#point-the-app-at-your-server)), then open Voxora and sign up. Sign-in notes that the connection isn't encrypted. That's expected here.

The server is only available while your PC is on.

## Point the app at your server

People never type an address. The app reads it from [`server.json`](../server.json) in this repository, so set it once, in the GitHub website if you like:

```json
{ "server": "https://chat.example.com" }
```

Every copy of the app picks it up the next time it opens, within a few minutes of the change. Until it's set, the app shows the sign-in screen and says Voxora isn't online yet. If you move the server later, change it here.

This file is public, so the address is too. Set `REGISTRATION=code` if only people you invite should be able to sign up. To use some other server in just one copy of the app, choose **Join a friend** under sign-in.

## Settings

They live in `deploy/.env`. After changing one, run `docker compose up -d`.

| Setting | What it does |
| --- | --- |
| `REGISTRATION` | `open`, `code` (needs `REGISTRATION_CODE`) or `closed` |
| `SMTP_URL`, `MAIL_FROM` | Turns on email verification and password recovery, for example `smtps://user:password@smtp.example.com:465` |
| `REQUIRE_EMAIL_VERIFICATION` | `true` stops people posting until they verify. Needs SMTP |
| `MAX_UPLOAD_MB` | Largest file people can send. Default 100 |
| `GIPHY_API_KEY` | Turns on GIF search. Free from [GIPHY](https://developers.giphy.com/) |
| `LINK_PREVIEWS` | `false` stops the server fetching previews of links |
| `STORAGE_DRIVER=s3` and `S3_*` | Keeps uploads in S3-compatible storage instead of on the server |

Keep `APP_SECRET` safe and don't change it. It protects two-factor secrets, and changing it locks out everyone who uses two-factor.

## Looking after it

```bash
docker compose ps                                  # is everything running?
docker compose logs -f server                      # live logs
docker compose run --rm backup                     # save a backup into deploy/backups
docker compose run --rm restore                    # list backups
docker compose stop server && docker compose run --rm restore NAME && docker compose up -d
```

A backup holds the database and uploaded files together, and is checked before it's restored. The newest 14 are kept (`BACKUP_KEEP`). Files kept in S3 aren't included. For a nightly backup, run `crontab -e` and add:

```
15 4 * * * cd /path/to/voxora/deploy && docker compose run --rm backup
```

Copy backups, and your `.env`, somewhere other than the server.

**Updating:** back up, replace the project files but keep `deploy/.env`, then run `docker compose up -d --build`. Database changes are applied on start.

**Helping someone who is locked out:**

```bash
docker compose exec server node dist/admin.js list-users
docker compose exec server node dist/admin.js reset-password USERNAME
docker compose exec server node dist/admin.js disable-2fa USERNAME
```

## When something doesn't work

| Problem | Likely cause |
| --- | --- |
| Chat works, but voice says it couldn't connect | UDP 7882 or TCP 7881 is blocked, or the address given during setup is wrong. Check `LIVEKIT_PUBLIC_URL` and, without a domain, `LIVEKIT_ARGS` |
| No certificate | DNS doesn't point to the server yet, or port 80 is closed. See `docker compose logs caddy` |
| "Something answered, but it isn't a Voxora server" | Another program uses that address or port |
| A strict office or school network blocks voice | It allows neither port. LiveKit can run a TURN relay on 443, which needs its own domain. See [LiveKit's guide](https://docs.livekit.io/home/self-hosting/deployment/) |
