'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, Card } from '@/components/kit';
import { ContractReview } from '@/components/ContractReview';
import type { Contract } from '@/lib/contract/schema';
import type { GmailScope } from '@/lib/sources/gmail';
import { GMAIL_SCOPE_COPY, GMAIL_SCOPE_LABEL } from '@/app/settings/scopes';

const field = 'w-full rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11';

export default function NewProject({ defaultScope, label }: { defaultScope: GmailScope; label: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [contract, setContract] = useState<Contract | null>(null);
  const [source, setSource] = useState<File | 'sample' | null>(null); // saved with the contract for PayPal evidence
  const [pasted, setPasted] = useState('');
  const [dragging, setDragging] = useState(false);
  const [repos, setRepos] = useState<string[]>([]);
  // Project settings, pre-filled from the contract.
  const [emails, setEmails] = useState('');
  const [repo, setRepo] = useState('');
  const [clientGithub, setClientGithub] = useState('');
  const [calendar, setCalendar] = useState(true);
  const [scope, setScope] = useState<GmailScope>(defaultScope);

  useEffect(() => { fetch('/api/github/repos').then((r) => r.json()).then((j) => setRepos(j.repos ?? [])).catch(() => {}); }, []);

  async function extract(body: FormData | null) {
    setBusy('Reading the contract…'); setError(null);
    const res = await fetch('/api/contracts/extract', body
      ? { method: 'POST', body }
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ sample: true }) });
    const j = await res.json();
    setBusy(null);
    if (!res.ok) return setError(j.error);
    setContract(j.contract);
    setEmails(j.contract.client.email);
    setRepo(j.contract.repo ?? '');
    setSource(body ? (body.get('file') as File) : 'sample');
  }
  const extractFile = (f: File) => { const fd = new FormData(); fd.append('file', f); void extract(fd); };

  async function startTracking() {
    setBusy('Starting tracking: creating PayPal invoices…'); setError(null);
    const fd = new FormData();
    fd.append('contract', JSON.stringify(contract));
    fd.append('project', JSON.stringify({ clientEmails: emails.split(/[\s,;]+/).filter(Boolean), ...(repo ? { repo } : {}), calendar, gmailScope: scope,
      clientGithub: clientGithub.split(/[\s,;]+/).map((l) => l.replace(/^@/, '')).filter(Boolean) }));
    if (source === 'sample') fd.append('sample', '1');
    else if (source?.type === 'application/pdf' || source?.name.toLowerCase().endsWith('.pdf')) fd.append('file', source);
    const created = await (await fetch('/api/contracts', { method: 'POST', body: fd })).json();
    if (created.error) { setBusy(null); return setError(created.error); }
    const res = await fetch(`/api/contracts/${created.id}/activate`, { method: 'POST' });
    const j = await res.json();
    if (!res.ok) { setBusy(null); setError(`Saved, but activation failed: ${j.error}`); return router.push(`/contracts/${created.id}`); }
    router.push(`/contracts/${created.id}`);
  }

  return (
    <div className="space-y-8 max-w-3xl">
      <div>
        <h1 className="text-3xl font-semibold tracking-tight">New project</h1>
        <p className="text-muted-foreground mt-1">Drop or paste a fixed-price milestone contract. Clause reads it, invoices each milestone on PayPal and keeps the receipts.</p>
      </div>

      {!contract && (
        <Card>
          <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); const f = e.dataTransfer.files[0]; if (f && !busy) extractFile(f); }}
            className={`flex flex-col items-center gap-4 py-8 px-4 border border-dashed rounded-lg ${dragging ? 'bg-muted' : ''}`}>
            <p className="text-sm text-muted-foreground">Drop a PDF or text file here</p>
            <input type="file" accept=".pdf,.txt,.md" disabled={!!busy} aria-label="Contract file"
              onChange={(e) => { const f = e.target.files?.[0]; if (f) extractFile(f); }}
              className="text-sm file:mr-3 file:rounded-lg file:border-0 file:bg-primary file:px-3 file:py-2 file:text-primary-foreground max-w-full max-md:min-h-11" />
            <span className="text-xs text-muted-foreground">or paste it</span>
            <textarea value={pasted} onChange={(e) => setPasted(e.target.value)} rows={5} disabled={!!busy} aria-label="Contract text"
              placeholder="Paste the contract text" className={field} />
            <div className="flex flex-wrap justify-center gap-3">
              <Button disabled={!!busy || pasted.trim().length < 50}
                onClick={() => extractFile(new File([pasted], 'contract.txt', { type: 'text/plain' }))}>Read pasted text</Button>
              <Button variant="secondary" disabled={!!busy} onClick={() => extract(null)}>Use the sample contract</Button>
            </div>
          </div>
        </Card>
      )}

      {busy && <p className="text-sm text-muted-foreground animate-pulse">{busy}</p>}
      {error && <p role="alert" className="text-sm text-status-red-text bg-status-red rounded-lg p-3">{error}</p>}

      {contract && (
        <ContractReview contract={contract} busy={!!busy} onConfirm={startTracking} onReset={() => setContract(null)} confirmLabel="Start tracking">
          <fieldset className="grid sm:grid-cols-2 gap-4 border-t pt-5">
            <legend className="sr-only">How Clause tracks this project</legend>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Client email(s)</span>
              <input value={emails} onChange={(e) => setEmails(e.target.value)} className={field} aria-describedby="emails-help" />
              <span id="emails-help" className="block text-xs text-muted-foreground">Separate several with commas.</span>
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">GitHub repo (optional)</span>
              <select value={repo} onChange={(e) => setRepo(e.target.value)} className={field}>
                <option value="">No repo</option>
                {[...new Set([...(contract.repo ? [contract.repo] : []), ...repos])].map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            </label>
            {repo && (
              <label className="space-y-1">
                <span className="text-xs text-muted-foreground">Client&apos;s GitHub account(s)</span>
                <input value={clientGithub} onChange={(e) => setClientGithub(e.target.value)} className={field} placeholder="jane-doe" aria-describedby="github-help" />
                <span id="github-help" className="block text-xs text-muted-foreground">Only approvals from these accounts count as the client&apos;s. Anyone else shows as unverified.</span>
              </label>
            )}
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={calendar} onChange={(e) => setCalendar(e.target.checked)} />
              Google Calendar: meetings with the client
            </label>
            <label className="space-y-1">
              <span className="text-xs text-muted-foreground">Gmail scope</span>
              <select value={scope} onChange={(e) => setScope(e.target.value as GmailScope)} className={field} aria-describedby="scope-help">
                <option value="client">Client mail: {GMAIL_SCOPE_LABEL.client}</option>
                <option value="labeled">Labelled &quot;{label}&quot;: {GMAIL_SCOPE_LABEL.labeled}</option>
              </select>
              <span id="scope-help" className="block text-xs text-muted-foreground">{GMAIL_SCOPE_COPY}</span>
            </label>
          </fieldset>
        </ContractReview>
      )}
    </div>
  );
}
