import { getDb } from '@/lib/db';
import { describeFile, fileKind, MAX_FILE } from '@/lib/court/files';
import { handle } from '../../../_util';

export const maxDuration = 60;

// Manual evidence: text (.eml, .txt, chat exports) is stored as text; photos and PDFs are
// stored as files (attached to PayPal on FIGHT) with Claude's description for the gatherer.
export const POST = handle(async (req: Request, { params }: { params: Promise<{ id: string }> }) => {
  const file = (await req.formData()).get('file') as File | null;
  if (!file) throw new Error('No file');
  const { kind, mime } = fileKind(file.name, file.type);
  if (kind === 'video') throw new Error('PayPal does not accept video. Share it on Google Drive with the buyer\'s email and send them the link by email; Clause checks the share.');
  if (kind === 'unsupported') throw new Error('Upload a photo (JPG, PNG, GIF), a PDF, or a text file (.eml, .txt, chat export).');
  const buf = Buffer.from(await file.arrayBuffer());
  if (kind === 'file' && buf.length >= MAX_FILE) throw new Error('PayPal accepts files under 10 MB.');
  const text = kind === 'file' ? await describeFile(file.name, mime, buf) : buf.toString('utf8').slice(0, 50_000);
  getDb().prepare('INSERT INTO uploads (dispute_id, name, mime, text, data) VALUES (?, ?, ?, ?, ?)')
    .run((await params).id, file.name, mime, text, kind === 'file' ? buf : null);
  return { ok: true };
});
