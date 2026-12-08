// Central config. All secrets come from .env (never committed).
const llmBaseURL = process.env.LLM_BASE_URL ?? 'https://openrouter.ai/api';
const openrouter = llmBaseURL.includes('openrouter');
const zapierToken = process.env.ZAPIER_TOKEN ?? '';

export const config = {
  paypal: {
    clientId: process.env.PAYPAL_CLIENT_ID ?? '',
    clientSecret: process.env.PAYPAL_CLIENT_SECRET ?? '',
    apiBase: 'https://api-m.sandbox.paypal.com',
    mcpUrl: 'https://mcp.sandbox.paypal.com/sse',
    // The webhook's id in the PayPal developer dashboard: each delivery's signature is checked against it.
    webhookId: process.env.PAYPAL_WEBHOOK_ID ?? '',
  },
  github: {
    token: process.env.GITHUB_TOKEN ?? '',
    mcpUrl: 'https://api.githubcopilot.com/mcp/',
    apiUrl: 'https://api.github.com', // REST: repo lookups, labels, the tracking poller
    // Fine-grained tokens limited to the project repos: reader for evidence, writer for milestone labels.
    reader: process.env.GITHUB_READER ?? '',
    // What the evidence reader uses: the reader token, else GITHUB_TOKEN. Neither set = GitHub is skipped.
    readToken: process.env.GITHUB_READER || process.env.GITHUB_TOKEN || '',
    writer: process.env.GITHUB_WRITER ?? '',
  },
  zapier: {
    // Real Zapier read server (managed mode): the token goes in an Authorization header, never in the URL.
    mcpUrl: zapierToken ? 'https://mcp.zapier.com/api/v1/connect' : '',
    token: zapierToken,
    drive: process.env.ZAPIER_DRIVE === '1', // Drive file reads; off by default
    taskBudget: Number(process.env.ZAPIER_TASK_BUDGET ?? 120), // each successful Zapier call costs 2 tasks
    // The label the `labeled` Gmail scope reads (the scope itself is a setting, src/lib/queries.ts).
    gmailLabel: process.env.GMAIL_LABEL || 'clause',
  },
  llm: {
    // OpenRouter's Anthropic-compatible endpoint; swap to Anthropic directly by
    // setting ANTHROPIC_API_KEY and LLM_BASE_URL=https://api.anthropic.com.
    // The key and the default model ids follow the address, so a leftover OpenRouter key is never sent to Anthropic.
    baseURL: llmBaseURL,
    openrouter, // OpenRouter calls are routed only to zero-data-retention providers (src/lib/llm.ts)
    apiKey: (openrouter ? process.env.OPENROUTER_API_KEY : process.env.ANTHROPIC_API_KEY) ?? '',
    models: {
      fast: process.env.MODEL_FAST ?? (openrouter ? 'anthropic/claude-haiku-5.5' : 'claude-haiku-5-5'),
      smart: process.env.MODEL_SMART ?? (openrouter ? 'anthropic/claude-haiku-5.5' : 'claude-haiku-5-5'),
    },
  },
  // Costs behind the expected value shown next to the verdict (src/lib/court/value.ts), in the dispute's currency.
  // fee: PayPal's US Standard Dispute Fee (USD 15; the High Volume fee is USD 30). PayPal charges it on claims and
  //   chargebacks, waives it for inquiries settled between buyer and seller, and refunds it if the seller wins,
  //   so value.ts counts it only on a lost fight. Check the current fee schedule for your country.
  // timeCost: about an hour of the seller's time to assemble and submit evidence.
  dispute: { fee: 15, timeCost: 25 },
  // Evals only (no defaults: the runner fails fast when one is missing).
  // alt: a second model family to cross-check the court, through the same OpenRouter path.
  // grader: a third family for any check that needs an LLM to grade text.
  eval: {
    alt: { smart: process.env.EVAL_ALT_SMART ?? '', fast: process.env.EVAL_ALT_FAST ?? '' },
    grader: process.env.EVAL_GRADER_MODEL ?? '',
  },
  // Telegram bot (scripts/telegram-bot.mts): verdicts with one-tap approve. Token from @BotFather.
  telegram: { botToken: process.env.TELEGRAM_BOT_TOKEN ?? '' },
  // Where the web app runs, for links in Telegram messages.
  appUrl: process.env.APP_URL ?? 'http://localhost:3100',
  dbPath: process.env.DB_PATH ?? 'data/clause.db',
  // Encrypts the database at rest when set (src/lib/db.ts). Losing it means losing the data.
  dbKey: process.env.DB_KEY ?? '',
};

/** Every credential the app reads, by name. The hosted tour (DEMO_ONLY=1) refuses to start while any is set
 *  (next.config.ts). Names only: never print a value. */
export const CREDENTIAL_NAMES = [
  'PAYPAL_CLIENT_ID', 'PAYPAL_CLIENT_SECRET', 'GITHUB_TOKEN', 'GITHUB_READER', 'GITHUB_WRITER', 'ZAPIER_TOKEN',
  'OPENROUTER_API_KEY', 'ANTHROPIC_API_KEY', 'TELEGRAM_BOT_TOKEN', 'DB_KEY',
] as const;
export const credentialsSet = () => CREDENTIAL_NAMES.filter((n) => !!process.env[n]);
