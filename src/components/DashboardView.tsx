// Projects and disputes lists. The app shows them on / and /disputes; the guided tour shows both (DashboardView).
import Link from 'next/link';
import type { listContracts, listDisputes } from '@/lib/queries';
import { Badge, human, money, statusTone } from '@/components/kit';
import { buttonVariants } from '@/components/ui/button';
import { cn } from 'cn';

type Project = Omit<ReturnType<typeof listContracts>[number], 'milestones'> & { milestones?: Record<string, { status: string; state: string }> };
type Disputes = Awaited<ReturnType<typeof listDisputes>>;

/** "3d 4h left" until PayPal's seller response deadline; urgent under 48 hours. */
function timeLeft(due: string, now: number) {
  const h = Math.round((Date.parse(due) - now) / 3_600_000);
  return { text: h <= 0 ? 'overdue' : `${Math.floor(h / 24)}d ${h % 24}h left`, urgent: h < 48 };
}

/** The first milestone not yet paid, and the project's status in one word. */
function progress(p: Project) {
  const ms = p.contract.milestones;
  const row = (id: string) => p.milestones?.[id];
  const next = ms.find((m) => row(m.id)?.status !== 'paid');
  const disputed = ms.some((m) => row(m.id)?.state === 'disputed');
  const status = disputed ? 'disputed' : !next ? 'paid' : p.status !== 'active' ? 'draft' : (row(next.id)?.state ?? 'open');
  return { next, status };
}

const primaryLink = cn(buttonVariants({ size: 'lg' }), 'px-3.5 max-md:h-11 hover:bg-primary-hover');

function Header({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {children && <p className="text-muted-foreground mt-1">{children}</p>}
      </div>
      {action}
    </div>
  );
}

export function ProjectsView({ contracts, newLink = true }: { contracts: Project[]; newLink?: boolean }) {
  return (
    <section>
      <Header title="Projects" action={newLink && contracts.length > 0 && <Link href="/contracts/new" className={primaryLink}>New project</Link>}>
        Each signed contract, its milestones and the proof Clause keeps for them.
      </Header>
      {!contracts.length ? (
        <div className="rounded-[10px] border bg-surface p-8 text-center">
          <p className="text-muted-foreground mb-4">No projects yet. Start from a signed contract.</p>
          {newLink && <Link href="/contracts/new" className={primaryLink}>New project</Link>}
        </div>
      ) : (
        <ul className="divide-y rounded-[10px] border">
          {contracts.map((p) => {
            const { next, status } = progress(p);
            const c = p.contract;
            return (
              <li key={p.id} className="relative grid grid-cols-2 md:grid-cols-[2fr_1.5fr_1fr_2fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface">
                <Link href={`/contracts/${p.id}`} className="font-medium after:absolute after:inset-0 col-span-2 md:col-span-1">{c.title}</Link>
                <span className="text-sm text-muted-foreground truncate">{c.client.name}{c.client.company ? ` · ${c.client.company}` : ''}</span>
                <span className="text-sm tabular-nums md:text-right">{money(c.totalPrice, c.currency)}</span>
                <span className="text-sm text-muted-foreground truncate">{next ? <>Next: {next.name}{next.dueDate ? ` · ${next.dueDate}` : ''}</> : 'All milestones paid'}</span>
                <span className="justify-self-start md:justify-self-end"><Badge tone={statusTone(status)}>{human(status)}</Badge></span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

export function DisputesView({ disputes, now }: { disputes: Disputes; now: number }) {
  // Waiting on you first, soonest deadline first; then the rest, newest first.
  const inbox = [...disputes].sort((a, b) => {
    const aw = a.status === 'WAITING_FOR_SELLER_RESPONSE', bw = b.status === 'WAITING_FOR_SELLER_RESPONSE';
    if (aw !== bw) return aw ? -1 : 1;
    return aw ? Date.parse(a.due ?? '') - Date.parse(b.due ?? '') : Date.parse(b.created) - Date.parse(a.created);
  });
  return (
    <section>
      <Header title="Disputes">Live from PayPal. The court prepares a response; nothing is sent until you approve it.</Header>
      {!disputes.length ? (
        <div className="rounded-[10px] border bg-surface p-8 text-center text-muted-foreground">No disputes. Nothing needs your response.</div>
      ) : (
        <ul className="divide-y rounded-[10px] border">
          {inbox.map((d) => {
            const left = d.due && d.status === 'WAITING_FOR_SELLER_RESPONSE' ? timeLeft(d.due, now) : null;
            return (
              <li key={d.id} className="relative grid grid-cols-2 md:grid-cols-[2fr_1fr_1fr_1fr_auto] items-center gap-x-4 gap-y-1 px-4 py-3 hover:bg-surface">
                <div className="col-span-2 md:col-span-1">
                  <Link href={`/disputes/${d.id}`} className="font-mono text-[13px] after:absolute after:inset-0">{d.id}</Link>
                  <div className="text-xs text-muted-foreground">{human(d.reason)}</div>
                </div>
                <span className="text-sm tabular-nums">{money(d.amount, d.currency)}</span>
                <span className={cn('text-sm', left?.urgent ? 'text-status-red-text font-medium' : 'text-muted-foreground')}>{left?.text ?? '—'}</span>
                <span className="text-sm">{d.run?.decision ? <span className="font-mono text-xs font-semibold">{d.run.decision}</span> : <span className="text-muted-foreground">No verdict</span>}</span>
                <span className="justify-self-start md:justify-self-end"><Badge tone={statusTone(d.status)}>{human(d.status)}</Badge></span>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The tour's dashboard: both lists on one page. */
export function DashboardView({ contracts, disputes, now }: { contracts: Project[]; disputes: Disputes; paidCount?: number; now: number }) {
  return (
    <div className="space-y-10">
      <DisputesView disputes={disputes} now={now} />
      <ProjectsView contracts={contracts} newLink={false} />
    </div>
  );
}
