// "Check what Clause understood": the extracted contract before invoices are created. Shared by /contracts/new and the tour.
import type { ReactNode } from 'react';
import { Button, Card, money } from '@/components/kit';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { Contract } from '@/lib/contract/schema';

/** children: extra settings shown above the buttons (the project settings on /contracts/new). */
export function ContractReview({ contract, busy, onConfirm, onReset, confirmLabel = 'Looks right: create PayPal invoices', children }: {
  contract: Contract; busy?: boolean; onConfirm: () => void; onReset: () => void; confirmLabel?: string; children?: ReactNode;
}) {
  return (
    <Card title="Check what Clause understood" action="extracted by Claude">
      <div className="space-y-6 text-sm">
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Title" value={contract.title} />
          <Field label="Total" value={money(contract.totalPrice, contract.currency)} />
          <Field label="Freelancer" value={`${contract.freelancer.name} (${contract.freelancer.email})`} />
          <Field label="Client" value={`${contract.client.name}${contract.client.company ? `, ${contract.client.company}` : ''} (${contract.client.email})`} />
        </div>
        <Table>
          <TableHeader><TableRow><TableHead>Milestone</TableHead><TableHead>Trigger</TableHead><TableHead>Terms</TableHead><TableHead className="text-right">Amount</TableHead></TableRow></TableHeader>
          <TableBody>
            {contract.milestones.map((m) => (
              <TableRow key={m.id}><TableCell className="whitespace-normal"><div className="font-medium">{m.name}</div><div className="text-xs text-muted-foreground">{m.deliverable}</div></TableCell>
                <TableCell>{m.trigger.replace('_', ' ')}{m.dueDate ? ` · ${m.dueDate}` : ''}</TableCell><TableCell>net {m.netDays}</TableCell>
                <TableCell className="text-right tabular-nums">{money(m.amount, contract.currency)}</TableCell></TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="grid sm:grid-cols-2 gap-4">
          <Field label="Early-pay discount" value={contract.earlyPayDiscount ? `${contract.earlyPayDiscount.pct}% within ${contract.earlyPayDiscount.withinDays} days → PayPal conditional rule` : '—'} />
          <Field label="Late fee" value={contract.lateFee ? `${contract.lateFee.pctPerMonth}%/month after ${contract.lateFee.graceDays} days` : '—'} />
          <Field label="In scope" value={contract.scope.deliverables.join('; ')} />
          <Field label="Out of scope" value={contract.scope.outOfScope.join('; ') || '—'} />
        </div>
        {children}
        <div className="flex gap-3 pt-2">
          <Button onClick={onConfirm} disabled={busy}>{confirmLabel}</Button>
          <Button variant="secondary" onClick={onReset} disabled={busy}>Start over</Button>
        </div>
      </div>
    </Card>
  );
}

function Field({ label, value }: { label: string; value: string }) {
  return <div><div className="text-xs text-muted-foreground">{label}</div><div className="mt-0.5">{value}</div></div>;
}
