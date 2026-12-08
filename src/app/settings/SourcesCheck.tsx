'use client';
import { useState } from 'react';
import { Badge, Button } from '@/components/kit';

/** Each source's configured state (set/unset, from the server) and a live connection check. */
export default function SourcesCheck({ sources }: { sources: { key: string; name: string; configured: boolean; via: string }[] }) {
  const [result, setResult] = useState<{ servers: string[]; notices: string[]; zapierTools: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function check() {
    setBusy(true); setError(null);
    const res = await fetch('/api/settings/sources', { method: 'POST' });
    const j = await res.json();
    setBusy(false);
    if (res.ok) setResult(j); else setError(j.error);
  }
  const state = (s: { key: string; configured: boolean }) => {
    if (!s.configured) return { tone: 'gray' as const, text: 'not set up' };
    if (!result || !['paypal', 'github', 'zapier'].includes(s.key)) return { tone: 'gray' as const, text: 'configured' };
    return result.servers.includes(s.key) ? { tone: 'green' as const, text: 'connected' } : { tone: 'red' as const, text: 'not connected' };
  };

  return (
    <div className="space-y-3 text-sm">
      <ul className="divide-y rounded-[10px] border">
        {sources.map((s) => {
          const st = state(s);
          return (
            <li key={s.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
              <span className="font-medium">{s.name}</span>
              <span className="text-xs text-muted-foreground">{s.via}</span>
              <span className="ml-auto"><Badge tone={st.tone}>{st.text}</Badge></span>
            </li>
          );
        })}
      </ul>
      {result?.notices.map((n) => <p key={n} role="status" className="rounded-lg bg-status-amber p-3 text-status-amber-text">{n}</p>)}
      {result && !result.notices.length && <p role="status" className="text-muted-foreground">Read-only check passed: no source exposes a write or search tool to the agents.</p>}
      {result?.servers.includes('zapier') && <p className="text-muted-foreground" data-testid="zapier-mode">Zapier: managed, {result.zapierTools} tools</p>}
      {error && <p role="alert" className="text-status-red-text">{error}</p>}
      <Button variant="secondary" disabled={busy} onClick={check}>{busy ? 'Checking…' : 'Check connections'}</Button>
    </div>
  );
}
