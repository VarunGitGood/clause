import { notFound } from 'next/navigation';
import { getContract } from '@/lib/queries';
import ContractView from './ContractView';

export const dynamic = 'force-dynamic';

export default async function ContractPage({ params }: PageProps<'/contracts/[id]'>) {
  const data = getContract((await params).id);
  if (!data) notFound();
  return <ContractView data={data} />;
}
