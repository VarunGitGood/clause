// Thin PayPal REST client for deterministic WRITES (and a few reads).
// Agents never call this; only the executor and contract planner do.
import { config } from './config';

let cached: { token: string; expires: number } | undefined;

export async function accessToken() {
  if (cached && cached.expires > Date.now() + 60_000) return cached.token;
  const auth = Buffer.from(`${config.paypal.clientId}:${config.paypal.clientSecret}`).toString('base64');
  const res = await fetch(`${config.paypal.apiBase}/v1/oauth2/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  });
  if (!res.ok) throw new Error(`PayPal auth ${res.status}: ${await res.text()}`);
  const j = await res.json();
  cached = { token: j.access_token, expires: Date.now() + j.expires_in * 1000 };
  return cached.token;
}

export class PayPalError extends Error {
  constructor(public status: number, public body: unknown, path: string) {
    super(`PayPal ${status} on ${path}: ${JSON.stringify(body).slice(0, 400)}`);
  }
}

export async function call<T = any>(method: string, path: string, body?: unknown, form?: FormData): Promise<T> {
  const headers: Record<string, string> = { Authorization: `Bearer ${await accessToken()}` };
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${config.paypal.apiBase}${path}`, {
    method, headers, body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
  });
  const text = await res.text();
  const json = text ? JSON.parse(text) : {};
  if (!res.ok) throw new PayPalError(res.status, json, path);
  return json;
}

// ---- Invoices ----
export const invoices = {
  nextNumber: () => call<{ invoice_number: string }>('POST', '/v2/invoicing/generate-next-invoice-number'),
  create: (invoice: unknown) => call<{ id?: string; href?: string }>('POST', '/v2/invoicing/invoices', invoice),
  get: (id: string) => call('GET', `/v2/invoicing/invoices/${id}`),
  send: (id: string, note?: string) =>
    call('POST', `/v2/invoicing/invoices/${id}/send`, { send_to_invoicer: true, note }),
  remind: (id: string, note: string) =>
    call('POST', `/v2/invoicing/invoices/${id}/remind`, { subject: 'Friendly reminder', note, send_to_invoicer: true }),
};

/** Create returns either {id} or a HATEOAS {href}; normalise to the invoice id. */
export function invoiceIdFrom(res: { id?: string; href?: string }) {
  return res.id ?? res.href?.split('/').pop() ?? '';
}

// ---- Webhooks ----
const WEBHOOK_MAX_AGE_MS = 5 * 60_000;

/** Why a webhook delivery is refused, or null when PayPal's verify endpoint confirms its signature and it was sent in
 *  the last 5 minutes. raw is the request body exactly as received (it must already parse as JSON): it is passed to
 *  PayPal untouched, because the signature covers those bytes. */
export async function webhookProblem(raw: string, headers: Headers, now = Date.now()): Promise<string | null> {
  if (!config.paypal.webhookId) return 'PAYPAL_WEBHOOK_ID is not set';
  const h = (name: string) => headers.get(`paypal-${name}`) ?? '';
  const sent = Date.parse(h('transmission-time'));
  if (!h('transmission-id') || !h('transmission-sig') || !h('cert-url') || !h('auth-algo') || Number.isNaN(sent)) return 'missing PayPal signature headers';
  if (Math.abs(now - sent) > WEBHOOK_MAX_AGE_MS) return 'transmission time outside the 5-minute window';
  const fields = { auth_algo: h('auth-algo'), cert_url: h('cert-url'), transmission_id: h('transmission-id'),
    transmission_sig: h('transmission-sig'), transmission_time: h('transmission-time'), webhook_id: config.paypal.webhookId };
  const res = await fetch(`${config.paypal.apiBase}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: `${JSON.stringify(fields).slice(0, -1)},"webhook_event":${raw}}`,
  });
  if (!res.ok) return `PayPal could not check the signature (${res.status})`;
  return (await res.json()).verification_status === 'SUCCESS' ? null : 'signature does not verify';
}

// ---- Disputes ----
export interface EvidenceFile { name: string; mime: string; data: Uint8Array }

/** multipart body for provide-evidence: the JSON `input` part plus one `evidence-file` part per file. */
export function evidenceForm(input: unknown, files: EvidenceFile[]) {
  const form = new FormData();
  form.append('input', new Blob([JSON.stringify(input)], { type: 'application/json' }));
  for (const f of files) form.append('evidence-file', new Blob([new Uint8Array(f.data)], { type: f.mime }), f.name);
  return form;
}

export const disputes = {
  list: () => call<{ items?: any[] }>('GET', '/v1/customer/disputes'),
  get: (id: string) => call('GET', `/v1/customer/disputes/${id}`),
  provideEvidence: (id: string, input: unknown, files: EvidenceFile[] = []) =>
    call('POST', `/v1/customer/disputes/${id}/provide-evidence`, undefined, evidenceForm(input, files)),
  sendMessage: (id: string, message: string) => {
    const form = new FormData();
    form.append('input', new Blob([JSON.stringify({ message })], { type: 'application/json' }));
    return call('POST', `/v1/customer/disputes/${id}/send-message`, undefined, form);
  },
  makeOffer: (id: string, amount: { currency_code: string; value: string }, note: string) =>
    call('POST', `/v1/customer/disputes/${id}/make-offer`, { note, offer_amount: amount, offer_type: 'REFUND' }),
  acceptClaim: (id: string, note: string) =>
    call('POST', `/v1/customer/disputes/${id}/accept-claim`, { note }),
};
