'use client';
import { useState } from 'react';
import type { GmailScope } from '@/lib/sources/gmail';
import { GMAIL_SCOPE_COPY, GMAIL_SCOPE_LABEL } from './scopes';

export default function GmailScopeForm({ initial, label }: { initial: GmailScope; label: string }) {
  const [scope, setScope] = useState(initial);
  const [error, setError] = useState<string | null>(null);

  async function choose(next: GmailScope) {
    setError(null);
    const res = await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ gmailScope: next }) });
    if (res.ok) setScope(next);
    else setError((await res.json()).error ?? 'Could not save');
  }

  return (
    <fieldset className="space-y-3 text-sm">
      <legend className="sr-only">What Clause asks Gmail for</legend>
      {(['client', 'labeled'] as const).map((s) => (
        <label key={s} className="flex items-start gap-2">
          <input type="radio" name="gmailScope" value={s} checked={scope === s} onChange={() => choose(s)} className="mt-1" />
          <span>
            <span className="font-medium">{s === 'client' ? 'Client mail' : `Labelled "${label}"`}</span>
            <span className="block text-muted-foreground">{GMAIL_SCOPE_LABEL[s]}</span>
          </span>
        </label>
      ))}
      <p className="text-muted-foreground">{GMAIL_SCOPE_COPY}</p>
      {error && <p role="alert" className="text-status-red-text">{error}</p>}
    </fieldset>
  );
}
