'use client';
import { useState } from 'react';
import { Button } from '@/components/kit';

const field = 'rounded-lg border bg-background px-2.5 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 max-md:min-h-11';

/** How often open projects are polled. 0 = off. */
export default function CadenceForm({ initial }: { initial: { githubMinutes: number; mailHours: number } }) {
  const [githubMinutes, setGithub] = useState(initial.githubMinutes);
  const [mailHours, setMail] = useState(initial.mailHours);
  const [saved, setSaved] = useState<string | null>(null);

  async function save() {
    const res = await fetch('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ githubMinutes, mailHours }) });
    setSaved(res.ok ? 'Saved' : (await res.json()).error);
  }

  return (
    <div className="space-y-3 text-sm">
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-48">GitHub: every</span>
        <select value={githubMinutes} onChange={(e) => setGithub(Number(e.target.value))} className={field}>
          {[5, 15, 30, 60, 0].map((m) => <option key={m} value={m}>{m ? `${m} minutes` : 'off'}</option>)}
        </select>
      </label>
      <label className="flex flex-wrap items-center gap-2">
        <span className="w-48">Gmail and Calendar: every</span>
        <select value={mailHours} onChange={(e) => setMail(Number(e.target.value))} className={field}>
          {[6, 12, 24, 48, 0].map((h) => <option key={h} value={h}>{h ? `${h} hours` : 'off (Sync now only)'}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">Gmail and Calendar also sync right after a delivery, when a dispute is linked, and on Sync now. Each Zapier call costs 2 tasks.</p>
      <div className="flex items-center gap-3">
        <Button onClick={save}>Save</Button>
        {saved && <span role="status" className="text-muted-foreground">{saved}</span>}
      </div>
    </div>
  );
}
