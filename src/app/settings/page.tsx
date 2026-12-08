import { Card } from '@/components/kit';
import { config } from '@/lib/config';
import { zapierUsageThisMonth } from '@/lib/mcp';
import { getGmailScope } from '@/lib/queries';
import { cadence } from '@/lib/tracking';
import CadenceForm from './CadenceForm';
import GmailScopeForm from './GmailScopeForm';
import SourcesCheck from './SourcesCheck';

export const dynamic = 'force-dynamic';

export default function SettingsPage() {
  const usage = zapierUsageThisMonth();
  // Set/unset only: never a URL, token or key.
  const sources = [
    { key: 'paypal', name: 'PayPal (sandbox)', configured: !!config.paypal.clientId && !!config.paypal.mcpUrl, via: 'invoices and disputes' },
    { key: 'github', name: 'GitHub', configured: !!config.github.mcpUrl && !!(config.github.readToken || config.github.token), via: 'pull requests, reviews, releases' },
    { key: 'zapier', name: 'Gmail and Google Calendar', configured: !!config.zapier.mcpUrl, via: 'through Zapier MCP, read-only' },
    { key: 'telegram', name: 'Telegram', configured: !!config.telegram.botToken, via: 'dispute alerts and approvals' },
  ];
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <Card title="Sources">
        <SourcesCheck sources={sources} />
      </Card>
      <Card title="Gmail scope">
        <GmailScopeForm initial={getGmailScope()} label={config.zapier.gmailLabel} />
      </Card>
      <Card title="Live tracking">
        <CadenceForm initial={cadence()} />
        <p className="mt-4 text-sm">
          {`Zapier this month: ${usage.calls} call(s), ${usage.tasks} task(s) used of the ${usage.budget}-task budget.`}
        </p>
        <p className="mt-2 text-sm text-muted-foreground">Google Calendar is switched on or off per project, on the project page.</p>
      </Card>
    </div>
  );
}
