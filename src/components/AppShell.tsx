'use client';
// The app frame: a left sidebar (Projects, Disputes, Settings) that becomes a top bar with a menu under 768px.
// The hosted tour (DEMO_ONLY, src/proxy.ts) serves only /tour, so it shows no links.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { FolderKanban, Menu, Scale, Settings, X } from 'lucide-react';
import { cn } from 'cn';

const NAV = [
  { href: '/', label: 'Projects', icon: FolderKanban, match: (p: string) => p === '/' || p.startsWith('/contracts') },
  { href: '/disputes', label: 'Disputes', icon: Scale, match: (p: string) => p.startsWith('/disputes') },
  { href: '/settings', label: 'Settings', icon: Settings, match: (p: string) => p.startsWith('/settings') },
];

function Logo() {
  return (
    <Link href="/" className="flex items-center gap-2 font-semibold tracking-tight text-foreground">
      <span className="size-5 rounded-[6px] bg-brand" aria-hidden />
      Clause
    </Link>
  );
}

function Nav({ onNavigate }: { onNavigate?: () => void }) {
  const path = usePathname();
  return (
    <ul className="space-y-1">
      {NAV.map(({ href, label, icon: Icon, match }) => {
        const active = match(path);
        return (
          <li key={href}>
            <Link href={href} onClick={onNavigate} aria-current={active ? 'page' : undefined}
              className={cn('flex h-11 md:h-9 items-center gap-2.5 rounded-lg px-3 text-sm',
                active ? 'bg-primary-soft text-primary-text font-medium' : 'text-muted-foreground hover:bg-accent hover:text-foreground')}>
              <Icon className="size-4" aria-hidden />{label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export function AppShell({ demoOnly, children }: { demoOnly: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const sandbox = <span className="rounded-full border px-2.5 py-0.5 font-mono text-[11px] text-muted-foreground">PayPal sandbox</span>;
  return (
    <div className="min-h-full">
      {/* Desktop sidebar */}
      <aside className="hidden md:flex fixed inset-y-0 left-0 w-56 flex-col border-r bg-surface px-3 py-5">
        <div className="px-3 mb-6"><Logo /></div>
        {!demoOnly && <nav aria-label="Main"><Nav /></nav>}
        <div className="mt-auto px-3">{sandbox}</div>
      </aside>
      {/* Mobile top bar */}
      <header className="md:hidden sticky top-0 z-20 border-b bg-background">
        <div className="flex h-14 items-center justify-between px-4">
          <Logo />
          {!demoOnly && (
            <button type="button" aria-expanded={open} aria-controls="mobile-nav" onClick={() => setOpen((o) => !o)}
              className="grid size-11 place-items-center rounded-lg hover:bg-accent" aria-label={open ? 'Close menu' : 'Open menu'}>
              {open ? <X className="size-5" /> : <Menu className="size-5" />}
            </button>
          )}
        </div>
        {open && <nav id="mobile-nav" aria-label="Main" className="border-t px-3 py-2"><Nav onNavigate={() => setOpen(false)} /></nav>}
      </header>
      <main className="md:pl-56">
        <div className="mx-auto w-full max-w-[1100px] px-4 py-6 md:px-8 md:py-10">{children}</div>
      </main>
    </div>
  );
}
