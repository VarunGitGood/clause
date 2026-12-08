import { config } from '../config';
import { runAgent } from '../llm';
import { Contract, contractProblems } from './schema';

const SYSTEM = `You extract structured data from a fixed-price, milestone-based Statement of Work (SOW).
Rules:
- Use only what the document says. Do not invent clauses. Omit optional fields that are not in the document.
- Convert percentages of the total into absolute milestone amounts. A deposit/upfront payment is milestone "m0" with trigger "on_sign".
- Milestone amounts must sum exactly to the total price.
- Dates in ISO format (YYYY-MM-DD).`;

/** PDF (base64) or plain text in, validated Contract out. */
export async function extractContract(doc: { pdfBase64?: string; text?: string }) {
  const source = doc.pdfBase64
    ? { type: 'document' as const, source: { type: 'base64' as const, media_type: 'application/pdf' as const, data: doc.pdfBase64 } }
    : { type: 'text' as const, text: doc.text ?? '' };
  let feedback = '';
  for (let attempt = 0; attempt < 2; attempt++) {
    const contract = await runAgent({
      model: config.llm.models.smart,
      system: SYSTEM,
      prompt: [source, { type: 'text', text: `Extract the contract.${feedback}` }],
      submit: { name: 'submit_contract', description: 'Submit the extracted contract', schema: Contract },
      maxTurns: 3,
    });
    const problems = contractProblems(contract);
    if (problems.length === 0) return contract;
    feedback = `\nA previous extraction failed these checks, fix them: ${problems.join('; ')}`;
  }
  throw new Error('Extraction failed validation twice');
}
