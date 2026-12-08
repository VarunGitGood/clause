import { readFile } from 'node:fs/promises';
import { Contract } from '@/lib/contract/schema';
import { audit } from '@/lib/db';
import { createLabels } from '@/lib/github-labels';
import { currentRepo } from '@/lib/github-repo';
import { createProject, defaultSettings, ProjectSettings } from '@/lib/projects';
import { listContracts } from '@/lib/queries';
import { handle } from '../_util';

export const GET = handle(async () => listContracts());

// multipart: contract=<JSON>, project=<ProjectSettings JSON> (optional; defaults from the contract) and the source
// PDF (file=<pdf> or sample=1), kept as COPY_OF_CONTRACT evidence.
export const POST = handle(async (req: Request) => {
  const form = await req.formData();
  const contract = Contract.parse(JSON.parse(String(form.get('contract'))));
  const settings = form.get('project') ? ProjectSettings.parse(JSON.parse(String(form.get('project')))) : defaultSettings(contract);
  const file = form.get('file') as File | null;
  const pdf = form.get('sample') ? await readFile('samples/sample-contract.pdf')
    : file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) ? Buffer.from(await file.arrayBuffer()) : null;
  const id = createProject(contract, settings, pdf);
  audit('human', 'project.create', { id, calendar: settings.calendar, gmailScope: settings.gmailScope, repo: !!settings.repo });
  await currentRepo(id); // store the repo's node ID now, so later renames and transfers are followed
  await createLabels(id); // one label per milestone; on failure the project page shows the [M<n>] fallback
  return { id };
});
