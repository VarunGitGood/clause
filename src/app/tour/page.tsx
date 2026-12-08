import type { Metadata } from 'next';
import { config } from '@/lib/config';
import recorded from './recorded.json';
import Tour, { type Recorded } from './Tour';

export const metadata: Metadata = {
  title: 'Clause · Tour',
  description: 'A guided tour of Clause: one PayPal dispute from a signed contract to evidence submitted, with a real court run.',
};

export default function TourPage() {
  return <Tour recorded={recorded as unknown as Recorded} costs={config.dispute} />;
}
