import { listRepos } from '@/lib/github-repo';
import { handle } from '../../_util';

/** Repos the GitHub reader token can see, for the project repo picker. Empty without a token. */
export const GET = handle(async () => ({ repos: await listRepos() }));
