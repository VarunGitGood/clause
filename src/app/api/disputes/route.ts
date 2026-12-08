import { listDisputes } from '@/lib/queries';
import { handle } from '../_util';

export const GET = handle(async () => listDisputes());
