'use client';
// A phone showing the Clause bot's Telegram chat. The verdict text and buttons come from the real formatter
// (src/lib/telegram.ts); tapping a button here only simulates what the bot does.
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';

export interface Bubble { html: string; buttons?: { text: string; onClick?: () => void }[]; reply?: boolean }

export function TelegramPreview({ bubbles, className = '' }: { bubbles: Bubble[]; className?: string }) {
  // Opens at the top of the chat, like Telegram at the first unread message; a new reply scrolls into view.
  const scroller = useRef<HTMLDivElement>(null);
  const seen = useRef(bubbles.length);
  useEffect(() => {
    if (bubbles.length > seen.current) scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: 'smooth' });
    seen.current = bubbles.length;
  }, [bubbles.length]);

  return (
    <div className={`w-[380px] shrink-0 rounded-[2.2rem] border-[6px] border-foreground bg-neutral-100 overflow-hidden shadow-xl ${className}`}>
      <div className="flex items-center gap-2.5 bg-background px-4 py-3 border-b">
        <span className="size-8 rounded-full bg-foreground grid place-items-center"><span className="size-3 rounded-[3px] bg-background" /></span>
        <div className="leading-tight"><div className="text-sm font-semibold">Clause</div><div className="text-[11px] text-muted-foreground">bot</div></div>
      </div>
      <div ref={scroller} className="h-[560px] overflow-y-auto">
        <div className="min-h-full p-3 space-y-3 flex flex-col justify-end">
          <AnimatePresence initial={false}>
            {bubbles.map((b, i) => (
              <motion.div key={i} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.25 }} className="space-y-1">
                <div className={`rounded-2xl rounded-bl-md bg-background px-3 py-2 text-[12.5px] leading-snug whitespace-pre-wrap shadow-sm ${b.reply ? 'border-l-2 border-foreground' : ''}`}
                  dangerouslySetInnerHTML={{ __html: b.html }} />
                {b.buttons && (
                  <div className="grid grid-cols-2 gap-1">
                    {b.buttons.map((x) => (
                      <button key={x.text} onClick={x.onClick} disabled={!x.onClick}
                        className="rounded-lg bg-background/80 px-2 py-2 text-[12px] font-medium shadow-sm enabled:hover:bg-background disabled:opacity-50">{x.text}</button>
                    ))}
                  </div>
                )}
              </motion.div>
            ))}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
}
