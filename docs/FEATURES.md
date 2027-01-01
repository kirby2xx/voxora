# Feature status

Version 1.0.0. This says plainly what has been proven and what hasn't.

## Tested with two accounts in two running copies of the app

Accounts, sign-in and staying signed in. Friends and presence. Servers, invites, channels, private channels, roles and the audit log. Live messages, mentions, replies, edits, reactions, typing, pins, search, pictures, custom emoji and soundboard uploads. Voice through a real LiveKit server, speaking indicators, mute, moderator mute. Webcam. Screen sharing with live stats, switching to full resolution, picture in picture. Private calls. The overlay window. All 15 settings pages. Recovery after losing the network.

## Tested by automated checks

Email codes and password recovery, two-factor and backup codes, session theft detection, account deletion, data export. Blocking, groups, timeouts, kicks, bans, reports, spam limits, ownership transfer. Upload checks. Protection against links that target the server's own network. Permission rules. S3 storage, against a stand-in. Redis mode. Backup, restore and damaged-backup detection. Push-to-talk logic, game matching, the microphone gate.

## Built, but not yet checked on a real Windows PC

These use Windows features, and development happened on Linux. Try them first:

- The installer, uninstaller, shortcuts, tray icon and start with Windows
- Push to talk and other keys while a game is in front
- Game detection
- Sharing one application's sound, and leaving Voxora's own sound out of a stream. This relies on Chromium support that Electron doesn't document yet. If Windows refuses, you're told the stream has no sound
- Graphics card encoding on AMD, NVIDIA and Intel. Stream stats show which one is really in use
- 1440p and 4K, and 60 FPS. Streaming was tested at 720p and 30 FPS
- The overlay over a running game, and Windows notifications

The Docker Compose files were checked for validity and each build step was run by hand, but the full stack hasn't been started in Docker yet. The GitHub release workflow and automatic updates haven't run either.

## Needs something from you

| Feature | What it needs |
| --- | --- |
| Email verification and password recovery | An SMTP account. Without one, accounts still work and the host can reset passwords |
| GIF search | A free GIPHY key. Pasting and uploading GIFs works without it |
| Updates | A public GitHub repository with releases |
| No SmartScreen warning | A code signing certificate |
| Voice on very strict networks | A TURN relay |

## Limits

- The overlay can't appear over exclusive full-screen games. That needs code inside the game, which anti-cheat software punishes.
- "Invite to play" can launch Steam games and bring friends into your voice channel. It can't join a friend's lobby.
- Messages are encrypted in transit but not end to end. Whoever hosts the server can read them.
- There's no mobile, Mac or browser version.
- Noise suppression is the standard WebRTC kind. Stronger tools use AI, which was ruled out.
