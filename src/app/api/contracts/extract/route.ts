import { readFile } from 'node:fs/promises';
import { extractContract } from '@/lib/contract/extract';
import { handle } from '../../_util';

export const maxDuration = 120;

// multipart: file=<pdf|txt>  or  JSON {sample: true}
export const POST = handle(async (req: Request) => {
  if (req.headers.get('content-type')?.includes('application/json')) {
    return { contract: await extractContract({ pdfBase64: (await readFile('samples/sample-contract.pdf')).toString('base64') }) };
  }
  const file = (await req.formData()).get('file') as File | null;
  if (!file) throw new Error('No file uploaded');
  const buf = Buffer.from(await file.arrayBuffer());
  const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
  return { contract: await extractContract(isPdf ? { pdfBase64: buf.toString('base64') } : { text: buf.toString('utf8') }) };
});
