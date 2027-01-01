// Loaded with --import by the tests only: answers in Discord's place.
import { discord } from '../../src/services/discordTemplate.js';
import { tpl } from './discord-template.js';
discord.load = async (code) => (code === 'clan123' ? { status: 200, data: Buffer.from(JSON.stringify(tpl)), truncated: false } : { status: 404, data: Buffer.from('{}'), truncated: false });
