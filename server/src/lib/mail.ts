import nodemailer from 'nodemailer';
import { config } from '../config.js';
import { log } from './log.js';

const transport = config.SMTP_URL ? nodemailer.createTransport(config.SMTP_URL) : null;
export const mailEnabled = !!transport;
/** Tests read codes from here instead of a mailbox. Only filled when SMTP_URL is unset and not in production. */
export const devOutbox: { to: string; subject: string; code: string }[] = [];

export async function sendCode(to: string, subject: string, intro: string, code: string) {
  if (!transport) {
    if (!config.isProd) { devOutbox.push({ to, subject, code }); log.info('email not configured, development code', { subject, code }); }
    return;
  }
  const text = `${intro}\n\n${code}\n\nThis code expires in 30 minutes. If you didn’t ask for it, you can ignore this email.\n\n${config.INSTANCE_NAME}`;
  const html = `<div style="font-family:system-ui,sans-serif;max-width:440px;margin:auto;padding:32px;background:#0b0b0e;color:#e9e8ee;border-radius:16px">
<p style="margin:0 0 20px;font-size:15px;line-height:1.5">${intro}</p><p style="margin:0 0 20px;font-size:30px;font-weight:700;letter-spacing:8px;color:#a78bfa">${code}</p>
<p style="margin:0;font-size:13px;color:#8f8d99">This code expires in 30 minutes. If you didn’t ask for it, you can ignore this email.</p></div>`;
  await transport.sendMail({ from: config.MAIL_FROM, to, subject, text, html }).catch((e) => log.error('email failed', { error: e.message }));
}
