import { randomBytes } from 'node:crypto';
import { db } from './db.js';
import { hashPassword } from './lib/crypto.js';

const [cmd, who] = process.argv.slice(2);
const help = `Voxora admin

  list-users                 everyone with an account
  reset-password <username>  set a new random password and sign them out everywhere
  disable-2fa <username>     for someone who lost their phone and backup codes
  verify-email <username>    mark their email as verified
  make-admin <username>      let them see instance health and direct-message reports
  remove-admin <username>`;
const user = async () => { const u = await db.user.findUnique({ where: { username: (who ?? '').toLowerCase() } }); if (!u) { console.error(`No account called "${who ?? ''}".`); process.exit(1); } return u; };
const set = async (data: object, msg: string) => { const u = await user(); await db.user.update({ where: { id: u.id }, data }); console.log(`${u.username}: ${msg}`); };
switch (cmd) {
  case 'list-users': console.table((await db.user.findMany({ where: { deletedAt: null }, orderBy: { createdAt: 'asc' } })).map((u) => ({ username: u.username, id: u.id, verified: !!u.emailVerifiedAt, twoFactor: u.totpEnabled, admin: u.isAdmin, created: u.createdAt.toISOString().slice(0, 10) }))); break;
  case 'reset-password': { const u = await user(), pw = randomBytes(12).toString('base64url'); await db.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(pw) } }); await db.session.deleteMany({ where: { userId: u.id } }); console.log(`New password for ${u.username}: ${pw}\nAsk them to change it in Settings > My Account.`); break; }
  case 'disable-2fa': await set({ totpEnabled: false, totpSecret: null, backupCodes: [] }, 'two-factor is off'); break;
  case 'verify-email': await set({ emailVerifiedAt: new Date() }, 'email verified'); break;
  case 'make-admin': await set({ isAdmin: true }, 'is now an admin'); break;
  case 'remove-admin': await set({ isAdmin: false }, 'is no longer an admin'); break;
  default: console.log(help);
}
await db.$disconnect();
