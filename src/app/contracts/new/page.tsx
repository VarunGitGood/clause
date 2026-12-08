import { config } from '@/lib/config';
import { getGmailScope } from '@/lib/queries';
import NewProject from './NewProject';

export const dynamic = 'force-dynamic';

export default function NewProjectPage() {
  return <NewProject defaultScope={getGmailScope()} label={config.zapier.gmailLabel} />;
}
