import type { GmailScope } from '@/lib/sources/gmail';

export const GMAIL_SCOPE_LABEL: Record<GmailScope, string> = {
  client: 'all mail to and from the client since the contract',
  labeled: 'only client mail you labelled for Clause',
};

export const GMAIL_SCOPE_COPY = "Zapier's Gmail connection can access your whole mailbox; this controls what Clause asks for. For a hard boundary, connect a separate business inbox.";
