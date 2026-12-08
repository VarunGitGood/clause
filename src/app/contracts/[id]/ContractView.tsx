'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Badge, Button, Card, money, statusTone } from '@/components/kit';
import { ProofMap } from '@/components/ProofMap';
import type { getContract } from '@/lib/queries';
import { GMAIL_SCOPE_LABEL } from '@/app/settings/scopes';
import { cn } from 'cn';

type Data = NonNullable<ReturnType<typeof getContract>>;

const at = (iso?: string) => (iso ? `${iso.replace('T', ' ').slice(0, 16)} UTC` : 'not yet');
const ago = (ms: number) => {
  const m = Math.max(0, Math.round(ms / 60_000));
  return m < 1 ? 'just now' : m < 60 ? `${m} min ago` : m < 48 * 60 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`;
};

/** readOnly: no buttons (the guided tour shows the page without a backend). onSync: the tour's replay; with readOnly,
 *  "Sync now" stays and calls it instead of the API, and syncing shows while the replay runs. */
export default function ContractView({ data, readOnly = false, onSync, syncing = false }: { data: Data; readOnly?: boolean; onSync?: () => void; syncing?: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ tone: 'ok' | 'err'; text: string } | null>(null);
  const { contract: c, milestones, timeline, id, status } = data;
  const rowFor = (mid: string) => milestones.find((m) => m.id === mid);
  // The milestone whose proof is shown: the first one not yet paid, or the last.
  const [selected, setSelected] = useState(() => (c.milestones.find((m) => rowFor(m.id)?.status !== 'paid') ?? c.milestones.at(-1))?.id);
  const proof = selected ? data.proof[selected] : undefined;
  const [allTimeline, setAllTimeline] = useState(false); // the latest 5 entries until "Show more"
  const [now] = useState(() => Date.now());
  // The reminder under review: drafted by the AI, editable, sent only when the seller confirms.
  const [reminder, setReminder] = useState<{ mid: string; text: string } | null>(null);

  async function draftReminder(mid: string) {
    setBusy('Writing a reminder…'); setMsg(null);
    const res = await fetch(`/api/contracts/${id}/milestones/${mid}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'draft_reminder' }) });
    const j = await res.json();
    setBusy(null);
    if (res.ok) setReminder({ mid, text: j.draft }); else setMsg({ tone: 'err', text: j.error });
  }

  async function post(url: string, body: unknown, label: string) {
    setBusy(label); setMsg(null);
    const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) });
    const j = await res.json();
    setBusy(null);
    const synced = j.tracking ? `; GitHub: ${j.tracking.github}; Gmail and Calendar: ${j.tracking.mail}; ${j.tracking.changed} milestone(s) moved` : '';
    setMsg(res.ok ? { tone: 'ok', text: j.note ? `Reminder sent: “${j.note}”` : j.paid !== undefined ? `${j.paid} new payment(s) found${synced}` : 'Done' } : { tone: 'err', text: j.error });
    router.refresh();
  }

  const paid = c.milestones.filter((m) => rowFor(m.id)?.status === 'paid').reduce((a, m) => a + m.amount, 0);
  const sync = () => post(`/api/contracts/${id}/sync`, {}, 'Checking PayPal, GitHub, Gmail and Calendar…');
  const lastSync = [data.synced.github, data.synced.mail].filter((x): x is string => !!x).sort().at(-1);

  return (
    <div className="space-y-8">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 md:gap-6">
        <div className="min-w-0">
          <div className="text-xs text-muted-foreground">Project · {c.client.name}{c.client.company ? `, ${c.client.company}` : ''}</div>
          <h1 className="text-2xl md:text-3xl font-semibold tracking-tight mt-1">{c.title}</h1>
          <p className="text-muted-foreground mt-1">{money(c.totalPrice, c.currency)} · {paid === c.totalPrice ? 'paid in full' : paid ? `${money(paid, c.currency)} paid` : 'nothing paid yet'}</p>
        </div>
        {!readOnly && status !== 'active' && (
          <Button disabled={!!busy} onClick={() => post(`/api/contracts/${id}/activate`, {}, 'Creating PayPal invoices…')}>Create PayPal invoices</Button>
        )}
      </div>

      {/* Sync line */}
      <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground" data-testid="sync-line">
        <span title={`GitHub checked ${at(data.synced.github)}; Gmail and Calendar checked ${at(data.synced.mail)}`} suppressHydrationWarning>
          {lastSync ? `Synced ${ago(now - Date.parse(lastSync))}` : 'Not synced yet'}
        </span>
        {(!readOnly || onSync) && <>·<button type="button" disabled={!!busy || syncing} onClick={onSync ?? sync} className="min-h-11 text-primary-text underline underline-offset-2 disabled:opacity-50">Sync now</button></>}
      </p>

      {busy && <p role="status" className="text-sm text-muted-foreground animate-pulse">{busy}</p>}
      {msg && <p role={msg.tone === 'ok' ? 'status' : 'alert'} className={cn('text-sm rounded-lg p-3', msg.tone === 'ok' ? 'border' : 'bg-status-red text-status-red-text')}>{msg.text}</p>}
      {data.repoUnavailable && <p role="status" className="text-sm text-status-amber-text bg-status-amber rounded-lg p-3">{data.repoUnavailable}</p>}

      {/* Milestone strip */}
      <section aria-labelledby="milestones">
        <h2 id="milestones" className="text-base font-semibold mb-3">Milestones</h2>
        <ol className="grid gap-3 md:grid-flow-col md:auto-cols-fr">
          {c.milestones.map((m, i) => {
            const row = rowFor(m.id);
            const st = row?.status ?? 'planned';
            const state = row?.state ?? 'open';
            const active = m.id === selected;
            return (
              <li key={m.id} className={cn('rounded-[10px] border p-4 flex flex-col gap-3', active && 'border-brand ring-1 ring-brand')}>
                <button type="button" onClick={() => setSelected(m.id)} aria-pressed={active} className="text-left min-h-11 -m-1 p-1 rounded-lg">
                  <div className="text-xs text-muted-foreground font-mono">M{i + 1} · {m.dueDate ?? m.trigger.replace('_', ' ')}</div>
                  <div className="font-medium mt-0.5">{m.name}</div>
                  <div className="text-xs text-muted-foreground mt-0.5 line-clamp-2">{m.deliverable}</div>
                </button>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="tabular-nums text-sm font-medium mr-auto">{money(m.amount, c.currency)}</span>
                  {state !== st && <Badge tone={statusTone(state)} title="Work">{state.replace('_', ' ')}</Badge>}
                  <Badge tone={statusTone(st)} title="Invoice">{state === st ? st : `invoice ${st}`}</Badge>
                </div>
                {row?.state_ref?.startsWith('http') && <a className="text-xs text-primary-text underline underline-offset-4" href={row.state_ref} target="_blank" rel="noreferrer">why {state.replace('_', ' ')}</a>}
                {!readOnly && st === 'drafted' && (
                  <Button variant="secondary" disabled={!!busy} onClick={() => {
                    const proofUrl = prompt('Link to the delivered work (release, staging URL, Figma)…') ?? '';
                    post(`/api/contracts/${id}/milestones/${m.id}`, { action: 'deliver', proofUrl }, 'Marking delivered and sending the invoice…');
                  }}>Mark delivered</Button>
                )}
                {!readOnly && st === 'sent' && (
                  <Button variant="secondary" disabled={!!busy || reminder?.mid === m.id} onClick={() => draftReminder(m.id)}>Send reminder</Button>
                )}
                {!readOnly && reminder?.mid === m.id && (
                  <div className="space-y-2">
                    <textarea aria-label="Reminder to the client (review before sending)" value={reminder.text} onChange={(e) => setReminder({ mid: m.id, text: e.target.value })}
                      className="w-full h-32 rounded-lg border bg-background p-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50" />
                    <div className="flex flex-wrap gap-2">
                      <Button disabled={!!busy || !reminder.text.trim()} onClick={() => {
                        const note = reminder.text; setReminder(null);
                        post(`/api/contracts/${id}/milestones/${m.id}`, { action: 'remind', note }, 'Sending the reminder…');
                      }}>Send to the client</Button>
                      <Button variant="secondary" disabled={!!busy} onClick={() => setReminder(null)}>Cancel</Button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      </section>

      {proof && (
        <section aria-labelledby="proof">
          <h2 id="proof" className="text-base font-semibold">Proof for {c.milestones.find((m) => m.id === selected)?.name}</h2>
          <p className="text-sm text-muted-foreground mt-1 mb-3">What Clause could show PayPal today if the client said this milestone never arrived.</p>
          <ProofMap elements={proof.elements} evidence={proof.evidence} meta={proof.meta} gaps={proof.gaps} storageKey={`project:${id}:${selected}`}
            empty={readOnly ? undefined : <>Nothing yet; new mail, events and GitHub activity arrive on the next sync. <button type="button" disabled={!!busy} onClick={sync} className="min-h-11 text-primary-text underline underline-offset-2">Sync now</button></>} />
        </section>
      )}

      <div className="grid md:grid-cols-2 gap-6">
        <Card title="Timeline" action="becomes dispute evidence">
          <ol className="space-y-3">
            {(allTimeline ? timeline : timeline.slice(-5)).map((t) => (
              <li key={t.id} className="flex flex-col sm:flex-row gap-1 sm:gap-3 text-sm">
                <span className="font-mono text-xs text-muted-foreground sm:w-32 shrink-0 tabular-nums pt-0.5">{t.at.slice(0, 16)}</span>
                <span><Badge tone={statusTone(t.kind)}>{t.kind.replace('_', ' ')}</Badge> {t.summary}
                  {t.ref?.startsWith('http') && <a className="text-primary-text underline underline-offset-4 ml-1" href={t.ref} target="_blank" rel="noreferrer">link</a>}</span>
              </li>
            ))}
            {!timeline.length && <li className="text-sm text-muted-foreground">Nothing yet.</li>}
          </ol>
          {timeline.length > 5 && (
            <button type="button" onClick={() => setAllTimeline(!allTimeline)} className="mt-3 min-h-11 text-sm text-primary-text underline underline-offset-2">
              {allTimeline ? 'Show less' : `Show more (${timeline.length - 5} earlier)`}
            </button>
          )}
        </Card>
        <Card title="Scope">
          <div className="text-sm space-y-4">
            <div className="text-muted-foreground">Signed {c.signedAt}{c.earlyPayDiscount && <> · {c.earlyPayDiscount.pct}% off if paid in {c.earlyPayDiscount.withinDays} days</>}</div>
            <div><div className="text-xs text-muted-foreground mb-1">Deliverables</div><ul className="list-disc ml-5 space-y-0.5">{c.scope.deliverables.map((d) => <li key={d}>{d}</li>)}</ul></div>
            <div><div className="text-xs text-muted-foreground mb-1">Out of scope</div><ul className="list-disc ml-5 space-y-0.5">{c.scope.outOfScope.map((d) => <li key={d}>{d}</li>)}</ul></div>
            {c.changeOrderRate && <div className="text-muted-foreground">Change orders billed at {money(c.changeOrderRate, c.currency)}/hour.</div>}
          </div>
        </Card>
      </div>

      <p className="text-sm text-muted-foreground">
        Tracking: client {data.clientEmails.join(', ')} · Gmail scope: {GMAIL_SCOPE_LABEL[data.gmailScope]} · GitHub: {c.repo ?? 'no repo'}
        {data.labels?.ok && <> · put the milestone&apos;s <code>M&lt;n&gt; · …</code> label on the PR that completes it</>}
      </p>
      {data.mirrors.map((m) => (
        <p key={m.milestoneId} className="text-sm text-muted-foreground">
          &quot;{c.milestones.find((x) => x.id === m.milestoneId)?.name}&quot; was delivered. Keep a local copy: <code>{m.command}</code>.
          GitHub&apos;s {m.branch} was at <code>{m.head_sha.slice(0, 12)}</code> when Clause saw the delivery.
        </p>
      ))}
      {data.labels && !data.labels.ok && (
        <p role="status" className="text-sm text-status-amber-text bg-status-amber rounded-lg p-3">
          Labels couldn&apos;t be created; put <code>[M&lt;n&gt;]</code> in the PR title instead.
        </p>
      )}
      {!readOnly && (
        <label className="flex items-center gap-2 text-sm min-h-11">
          <input type="checkbox" className="size-4 accent-primary" checked={data.calendar} disabled={!!busy} onChange={async (e) => {
            const res = await fetch(`/api/contracts/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ calendar: e.target.checked }) });
            setMsg(res.ok ? null : { tone: 'err', text: (await res.json()).error });
            router.refresh();
          }} />
          Read Google Calendar for this project (only meetings with the client)
        </label>
      )}
    </div>
  );
}
