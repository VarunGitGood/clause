import { listContracts } from '@/lib/queries';
import { ProjectsView } from '@/components/DashboardView';

export const dynamic = 'force-dynamic';

export default function Projects() {
  return <ProjectsView contracts={listContracts()} />;
}
