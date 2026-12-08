import { getDisputeDetail, listContracts } from '@/lib/queries';
import Courtroom from './Courtroom';

export const dynamic = 'force-dynamic';

export default async function DisputePage({ params }: PageProps<'/disputes/[id]'>) {
  const { id } = await params;
  const detail = await getDisputeDetail(id);
  const contracts = listContracts().map((c) => ({ id: c.id, label: `${c.contract.title} · ${c.contract.client.name}` }));
  return <Courtroom id={id} initial={detail} contracts={contracts} />;
}
