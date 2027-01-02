# Feature status

Version 1.4.0. This says plainly what has been proven and what hasn't.

## Tested with two accounts in two running copies of the app

Accounts, sign-in and staying signed in. Profile banners. Scheduled messages, saved messages and reminders. Voice channel links. Friends and presence. Servers, invites, channels, private channels and the audit log. Roles: colours, gradients, icons, permissions, ranking, giving them to many people or from a profile, roles members pick themselves, and viewing the server as a role. Live messages, mentions, replies, edits, reactions, typing, pins, search, pictures, custom emoji and soundboard uploads. Voice through a real LiveKit server, speaking indicators, mute, moderator mute. Webcam. Screen sharing with live stats, switching to full resolution, picture in picture. Private calls. The overlay window. All 15 settings pages. Recovery after losing the network.

## Tested by automated checks

Email codes and password recovery, two-factor and backup codes, session theft detection, account deletion, data export. Blocking, groups, timeouts, kicks, bans, reports, spam limits, ownership transfer. Upload checks. Protection against links that target the server's own network. Permission rules. S3 storage, against a stand-in. Redis mode. Backup, restore and damaged-backup detection. Push-to-talk logic, game matching, the microphone gate.

## Checked on real Windows by the "Windows check" workflow

Installing, desktop and Start menu shortcuts, starting, and uninstalling. A real push-to-talk key press. Listing running programs for game detection. Listing screens and windows to share. Encrypting the saved sign-in. **Host on this PC**: one copy of the app hosts, a second joins by invite link, and they chat, talk and share a webcam. Hosting also resumes after the app is killed.

## Built, but not yet tried on a gaming PC

The Windows check runs on a machine with no graphics card, sound or games. Try these first:

- Push to talk while a game is in front, and recognising a real game
- The tray icon and starting with Windows
- **Importing a Discord template.** Tested from link to finished server using a sample in Discord's documented format. It hasn't yet been run against Discord itself.
- Hosting over Tailscale between two real homes
- Sharing one application's sound, and leaving Voxora's own sound out of a stream. This relies on Chromium support that Electron doesn't document yet. If Windows refuses, you're told the stream has no sound
- Graphics card encoding on AMD, NVIDIA and Intel. Stream stats show which one is really in use
- 1440p and 4K, and 60 FPS. Streaming was tested at 720p and 30 FPS
- The overlay over a running game, and Windows notifications

The Docker Compose files were checked for validity and each build step was run by hand, but the full stack hasn't been started in Docker yet. Automatic updates haven't been exercised yet, because this is the first release with an update feed.

## Needs something from you

| Feature | What it needs |
| --- | --- |
| Email verification and password recovery | An SMTP account. Without one, accounts still work and the host can reset passwords |
| GIF search | A free GIPHY key. Pasting and uploading GIFs works without it |
| Updates | A public GitHub repository with releases |
| No SmartScreen warning | A code signing certificate |
| Voice on very strict networks | A TURN relay |

## Limits

- A role with moderator permissions can't be given automatically on joining or picked by members. That is deliberate.
- Viewing the server as a role changes only what your own app shows. Anything you do while viewing is still done as you.
- Scheduled messages and reminders run on the hosting PC. If it was off, a message up to an hour late still goes out on the next start. A later one waits for its author to decide.
- Discord templates hold no messages, members, emoji or bots, so those can't be imported. Forum, media and announcement channels become text channels, stages become voice channels, and permissions set for one person are dropped. Permissions Voxora doesn't have, such as threads and events, are ignored.
- The overlay can't appear over exclusive full-screen games. That needs code inside the game, which anti-cheat software punishes.
- "Invite to play" can launch Steam games and bring friends into your voice channel. It can't join a friend's lobby.
- Messages are encrypted in transit but not end to end. Whoever hosts the server can read them.
- There's no mobile, Mac or browser version.
- Noise suppression is the standard WebRTC kind. Stronger tools use AI, which was ruled out.
