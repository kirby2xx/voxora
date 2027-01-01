# Privacy and security

## What a server stores

| Data | Kept until |
| --- | --- |
| Username, display name, email, profile and pictures | You change them or delete your account |
| Password, as an Argon2id hash only | You delete your account |
| Two-factor secret, encrypted. Backup codes, hashed | You turn two-factor off |
| Signed-in devices: name, IP address, last active | You sign out, or 60 days without use |
| Friends, blocks, memberships, roles, mute settings | You remove them or delete your account |
| Messages, reactions and files | You or a moderator deletes them. Account deletion can include them |
| Audit logs, bans and reports. A report keeps a copy of the message | The server is deleted |

Voice, video and screen sharing pass through LiveKit live and aren't recorded. Your online status and current game are held in memory only.

**The host can read everything stored on their server, including direct messages.** Only use a server run by someone you trust.

Settings > Privacy and safety shows this list and lets you download your data. Voxora has no analytics, ads or outside tracking.

### Connections to other companies

- **Link previews and GIFs** are fetched by your server, so the sites see its address and not yours. Hosts can turn previews off.
- **GIF search**, if the host sets it up, sends your search words to GIPHY through the server.
- **Spell check** may download a dictionary from Google once. You can turn it off under Advanced.
- **GitHub** is contacted for update checks, and at start to look up the server's address.

## How it's protected

- **Sign-in:** Argon2id hashing. Tokens last 15 minutes and refresh tokens change on every use. Reusing an old one ends the session. Attempts are limited, and unknown accounts take as long to reject as real ones.
- **On your PC:** sign-in is encrypted by Windows for your account.
- **Permissions:** decided on the server for every action. Hidden channels are never sent to people who can't see them. Moderators can't act on people at or above their own role, or grant what they don't have.
- **Uploads:** recognised by content, not name. Profile pictures are redrawn, which removes hidden data. Location data is removed from JPEG photos. Only pictures, video and audio open in place.
- **Messages:** shown without ever becoming HTML, backed by a strict content security policy.
- **Database:** all queries are parameterised.
- **Links:** previews can't reach private networks, including through redirects or DNS tricks.
- **Desktop app:** sandboxed, context isolated, no Node.js in the interface. Messages to the Windows side are checked for origin and content.
- **Games:** nothing is injected, hooked or read. Voxora lists running program names, checks only the keys you bind, and draws its overlay as an ordinary window.

## Connecting without HTTPS

The app allows it for home networks and VPNs, and warns first. Without HTTPS, others on the network could read your password and messages. Voice and video stay encrypted either way.
