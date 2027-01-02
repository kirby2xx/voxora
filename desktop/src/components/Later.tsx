import { AlarmClock, Bookmark, Clock, Paperclip, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { Saved, Scheduled } from '@voxora/shared';
import { jumpTo } from '../lib/actions';
import { api } from '../lib/api';
import { full, plural, when } from '../lib/format';
import { localInput, presets, unsave } from '../lib/later';
import { Markdown } from '../lib/markdown';
import { attempt, channelName, close, open, set, toast, useStore, type Modal as M } from '../state/store';
import { Message } from './Message';
import { Action, Area, Button, cx, Empty, field, Icon, Modal, Note, Spinner, Tabs } from './ui';

function When({ value, onChange }: { value: Date | null; onChange: (d: Date | null) => void }) {
  const [list] = useState(() => presets());
  return <div><div className="flex flex-wrap gap-2">{list.map(([l, d]) => <button key={l} aria-pressed={+d === +(value ?? 0)} onClick={() => onChange(d)} className={cx('h-9 rounded-lg border px-3.5 font-medium', +d === +(value ?? 0) ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}>{l}</button>)}</div>
    <label className="mt-4 block"><span className="mb-1.5 block text-[.8125rem] font-semibold text-dim">Date and time</span><input type="datetime-local" value={value ? localInput(value) : ''} min={localInput(new Date())} onChange={(e) => onChange(e.target.value ? new Date(e.target.value) : null)} className={cx(field, 'h-10')} /></label>{value && <p className={cx('mt-2 text-[.8125rem]', +value < Date.now() ? 'text-bad' : 'text-faint')}>{+value < Date.now() ? 'That time has passed.' : full(+value)}</p>}</div>;
}
const place = (id: string) => { const s = useStore.getState(), c = s.channels[id]; return c ? `${c.serverId ? '#' : ''}${channelName(s, id)}${c.serverId ? ` in ${s.servers[c.serverId]?.name}` : ''}` : 'a channel you can’t see'; };

export function ScheduleModal({ m }: { m: Extract<M, { t: 'schedule' }> }) {
  const [at, setAt] = useState<Date | null>(m.edit && !m.edit.error ? new Date(m.edit.sendAt) : null), [text, setText] = useState(m.content), serverId = useStore((s) => s.channels[m.channelId]?.serverId ?? null);
  const go = async () => { const b = { content: text, sendAt: at!.toISOString() }; if (m.edit) await api.patch(`/scheduled/${m.edit.id}`, b); else await api.post(`/channels/${m.channelId}/scheduled`, { ...b, ...m.extra }); m.done?.(); close(); toast(`Scheduled for ${full(+at!)}.`, 'ok'); };
  return <Modal title={m.edit ? 'Change scheduled message' : 'Schedule message'} sub={`Goes to ${place(m.channelId)}. Your app doesn’t need to be open, but the PC hosting the server does.`} foot={<><Button kind="ghost" onClick={close}>Cancel</Button><Action disabled={!at || +at < Date.now() || (!text.trim() && !m.files)} run={go}>{m.edit ? 'Save' : 'Schedule'}</Action></>}>
    <div className="mb-5">{m.edit ? <Area label="Message" max={4000} rows={3} value={text} onChange={setText} /> : <div className="max-h-40 overflow-y-auto rounded-xl border border-line bg-raised px-3.5 py-2.5"><Markdown text={text} serverId={serverId} />{m.files > 0 && <div className="flex items-center gap-1.5 text-[.8125rem] text-dim"><Paperclip size={13} />{plural(m.files, 'file')}</div>}</div>}</div><When value={at} onChange={setAt} /></Modal>;
}
export function RemindModal({ m }: { m: Extract<M, { t: 'remind' }> }) {
  const was = useStore((s) => s.later?.saved.find((x) => x.messageId === m.message.id)?.remindAt), [at, setAt] = useState<Date | null>(was && Date.parse(was) > Date.now() ? new Date(was) : null);
  return <Modal title="Remind me about this" sub="The message is saved, and you get a reminder at the time you pick." foot={<><Button kind="ghost" onClick={close}>Cancel</Button><Action disabled={!at || +at < Date.now()} run={async () => { await api.put(`/me/saved/${m.message.id}`, { remindAt: at!.toISOString() }); close(); toast(`Reminder set for ${full(+at!)}.`, 'ok'); }}>Set reminder</Action></>}><When value={at} onChange={setAt} /></Modal>;
}
function SavedRow({ s }: { s: Saved }) {
  const m = s.message, serverId = useStore((x) => (m ? x.channels[m.channelId]?.serverId ?? null : null)), jump = () => { set({ modals: [] }); void jumpTo(m!.channelId, m!.id); };
  return <li className={cx('rounded-xl border bg-raised', s.due ? 'border-accent' : 'border-line')}><div className="flex items-center gap-1 pt-2 pr-2 pl-4 text-xs text-faint"><span className="min-w-0 flex-1 truncate">{m ? `${place(m.channelId)}, ${when(m.createdAt)}` : 'You can no longer read this message'}</span>{m && <Button small kind="ghost" onClick={jump}>Jump</Button>}{m && <Icon label={s.remindAt && !s.due ? 'Change reminder' : 'Remind me'} size={28} onClick={() => open({ t: 'remind', message: m })}><AlarmClock size={15} /></Icon>}{s.due && <Button small kind="soft" onClick={() => attempt(() => api.put(`/me/saved/${s.messageId}`, { remindAt: null }))}>Done</Button>}<Icon label="Remove from saved" size={28} onClick={() => unsave(s.messageId)}><Trash2 size={15} /></Icon></div>
    {m && <div className="pb-2 [&_.msg]:mt-0 [&_.msg]:px-4 [&_.msg]:hover:bg-transparent"><Message m={m} head serverId={serverId} still /></div>}{s.remindAt && <div className={cx('flex items-center gap-1.5 border-t border-line px-4 py-2 text-[.8125rem]', s.due ? 'font-semibold text-accent-text' : 'text-dim')}><AlarmClock size={14} />{s.due ? `Reminder from ${when(s.remindAt)}` : full(s.remindAt)}</div>}</li>;
}
function ScheduledRow({ s }: { s: Scheduled }) {
  const serverId = useStore((x) => x.channels[s.channelId]?.serverId ?? null);
  return <li className={cx('rounded-xl border bg-raised p-4', s.error ? 'border-bad/50' : 'border-line')}><div className="mb-1.5 flex items-center gap-2 text-[.8125rem]"><Clock size={14} className="text-faint" /><span className="min-w-0 flex-1 truncate"><b>{full(s.sendAt)}</b> <span className="text-faint">to {place(s.channelId)}</span></span></div><div className="max-h-32 overflow-y-auto"><Markdown text={s.content} serverId={serverId} /></div>{s.files > 0 && <div className="mt-1 flex items-center gap-1.5 text-[.8125rem] text-dim"><Paperclip size={13} />{plural(s.files, 'file')}</div>}{s.error && <p className="mt-2 text-[.8125rem] text-bad">{s.error}</p>}
    <div className="mt-3 flex gap-2"><Button small kind="soft" onClick={() => open({ t: 'schedule', channelId: s.channelId, content: s.content, files: s.files, edit: s })}>{s.error ? 'Reschedule' : 'Change'}</Button><Button small kind="soft" onClick={() => attempt(() => api.post(`/scheduled/${s.id}/send`), 'Sent.')}>Send now</Button><Button small kind="ghost" onClick={() => open({ t: 'confirm', title: 'Delete this scheduled message?', body: 'It won’t be sent.', yes: 'Delete', danger: true, run: () => api.del(`/scheduled/${s.id}`) })}>Delete</Button></div></li>;
}
export function LaterModal({ tab: first }: { tab?: 'saved' | 'scheduled' }) {
  const l = useStore((s) => s.later), [tab, setTab] = useState(first ?? (l?.scheduled.some((s) => s.error) && !l.saved.some((s) => s.due) ? 'scheduled' : 'saved'));
  const saved = [...(l?.saved ?? [])].sort((a, b) => Number(b.due) - Number(a.due));
  return <Modal wide="max-w-2xl" title="Saved and scheduled" sub="Only you can see these."><Tabs value={tab} onChange={setTab} options={[{ value: 'saved', label: `Saved${saved.length ? ` (${saved.length})` : ''}` }, { value: 'scheduled', label: `Scheduled${l?.scheduled.length ? ` (${l.scheduled.length})` : ''}` }]} /><div className="mt-4 min-h-64">
    {!l ? <div className="grid h-60 place-items-center"><Spinner /></div> : tab === 'saved' ? saved.length ? <ul className="space-y-2.5">{saved.map((s) => <SavedRow key={s.messageId} s={s} />)}</ul> : <div className="h-60"><Empty icon={<Bookmark size={32} />} title="Nothing saved yet">Right-click a message and choose Save message or Remind me.</Empty></div>
      : <>{l.scheduled.length ? <ul className="space-y-2.5">{l.scheduled.map((s) => <ScheduledRow key={s.id} s={s} />)}</ul> : <div className="h-60"><Empty icon={<Clock size={32} />} title="Nothing scheduled">Write a message, then right-click Send, or press + and choose Schedule message.</Empty></div>}<div className="mt-4"><Note>If the hosting PC is off when a message is due, it goes out on the next start if that’s within an hour. After that it waits here for you to decide.</Note></div></>}</div></Modal>;
}
