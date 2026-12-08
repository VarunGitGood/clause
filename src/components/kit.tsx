// App-level building blocks on top of shadcn/ui (src/components/ui). White surfaces, one warm primary (globals.css
// tokens); status colours are muted fills only.
import type { ComponentProps, ReactNode } from 'react';
import { cn } from 'cn';
import { Button as UiButton } from '@/components/ui/button';
import { Card as UiCard, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

export function Card({ title, action, children, className = '' }: { title?: ReactNode; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <UiCard className={cn('shadow-none ring-0 border', className)}>
      {title && (
        <CardHeader className="border-b">
          <CardTitle>{title}</CardTitle>
          {action && <CardAction className="self-center text-xs text-muted-foreground">{action}</CardAction>}
        </CardHeader>
      )}
      <CardContent>{children}</CardContent>
    </UiCard>
  );
}

const TONE = {
  green: 'bg-status-green text-status-green-text',
  amber: 'bg-status-amber text-status-amber-text',
  red: 'bg-status-red text-status-red-text',
  blue: 'bg-status-blue text-status-blue-text',
  gray: 'bg-status-gray text-status-gray-text',
};
export type Tone = keyof typeof TONE;

/** Status pill: a muted fill with dark text. */
export function Badge({ tone = 'gray', children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span title={title} className={cn('inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium whitespace-nowrap', TONE[tone])}>{children}</span>;
}

/** primary: at most one per view. Tap targets are 44px tall on small screens. */
export function Button({ variant = 'primary', className, ...props }: Omit<ComponentProps<typeof UiButton>, 'variant'> & { variant?: 'primary' | 'secondary' | 'danger' }) {
  const v = ({ primary: 'default', secondary: 'outline', danger: 'destructive' } as const)[variant];
  return <UiButton variant={v} size="lg" className={cn('px-3.5 max-md:h-11', variant === 'primary' && 'hover:bg-primary-hover active:bg-primary-active', className)} {...props} />;
}

/** green = accepted/paid/won, amber = in progress/gap/waiting, red = disputed/deadline/failed, blue = syncing. */
export function statusTone(status: string): Tone {
  if (/PAID|paid|RESOLVED|executed|accepted|won|proven/i.test(status)) return 'green';
  if (/failed|rejected|disputed|overdue|missing/i.test(status)) return 'red';
  if (/running|syncing/i.test(status)) return 'blue';
  if (/WAITING_FOR_SELLER|sent|awaiting|in_progress|delivered|drafted|partial|gap/i.test(status)) return 'amber';
  return 'gray';
}

export const money = (n: number, c = 'USD') => new Intl.NumberFormat('en-US', { style: 'currency', currency: c }).format(n);
export const human = (s: string) => s.replaceAll('_', ' ').toLowerCase();
