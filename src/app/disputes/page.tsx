import { listDisputes } from '@/lib/queries';
import { DisputesView } from '@/components/DashboardView';

export const dynamic = 'force-dynamic';

export default async function Disputes() {
  const disputes = await listDisputes().catch(() => []);
  return <DisputesView disputes={disputes} now={requestTime()} />;
}

// Read once per request (the page is dynamic), outside render so the component stays pure.
function requestTime() {
  return Date.now();
}
