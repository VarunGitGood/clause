# Clause

Clause keeps the receipts for freelance work. It collects proof while the work happens, so when a client disputes a PayPal payment, the case is already built.

![Sync now on a project: new GitHub, Gmail and Calendar records land on the right milestone, and M2 moves to accepted](docs/demo.gif)

**Live demo: [clause.vrun.in](https://clause.vrun.in)**, a guided tour of one dispute from contract to evidence sent. No account needed.

Built for the [PayPal AI Hackathon](https://paypalaihackathon.devpost.com/). It runs on the PayPal sandbox.

## How it works

1. **Contract in.** Drop in a signed milestone contract. Each milestone becomes a PayPal invoice.
2. **Proof collected.** Clause watches GitHub, Gmail and Calendar, and files each record under its milestone as a tamper-evident snapshot.
3. **Strength set by code.** Records are ranked by who wrote them: system records first, then the client's own words, then your claims.
4. **Dispute.** Two AI lawyers argue the case and a judge rules fight, settle or refund.
5. **You approve.** Code checks every citation, then sends the evidence to PayPal. Nothing is sent without you.

| A project: milestones and their proof | A dispute: the verdict and the case file |
|---|---|
| ![The project page: three milestones and the Proof Map for M2](docs/screenshots/project.png) | ![The case page: the judge rules FIGHT, with the case file below](docs/screenshots/case.png) |

## Built with

Next.js 16 and TypeScript, Tailwind CSS, SQLite (encrypted at rest), PayPal's MCP server and REST API (sandbox), the GitHub API and MCP server, Zapier MCP for Gmail and Calendar, Claude through OpenRouter, and Cloudflare Workers for the hosted tour.

## Architecture

```mermaid
flowchart TD
  C["Signed contract"] -->|"Claude extracts the milestones, you confirm"| P["Project<br/>one PayPal invoice per milestone"]
  P --> S["Sources (code, read-only)<br/>GitHub · Gmail + Calendar via Zapier MCP · PayPal MCP"]
  S -->|"poller and Sync now"| SN[("Snapshots<br/>append-only, hash-chained")]
  SN --> ST["Milestone states<br/>open → in progress → delivered → accepted → paid"]
  SN --> PM["Proof Map per milestone<br/>evidence tiers A–D"]
  D["PayPal dispute"] --> K["Case file<br/>snapshots + one live refresh"]
  SN --> K
  K --> DEF["Defense (LLM)"]
  K --> CLA["Claimant (LLM)"]
  DEF --> J["Judge (LLM)<br/>FIGHT / SETTLE / ACCEPT"]
  CLA --> J
  J --> G{"Guardrails (code)"}
  G -->|"rejected: one retry"| J
  G --> A["You approve: web app or Telegram"]
  A --> X["Executor (code, no LLM)"]
  X --> PP["PayPal Disputes API"]
```

## Safety

- Models only read. Code runs every search and every write.
- Every citation must point to real evidence, and FIGHT needs the Proof Map.
- Nothing reaches PayPal until you approve, payment reminders included.
- A client's approval counts only from their own email or the GitHub accounts you name as theirs.
- The app answers only its own pages, and a PayPal webhook counts only with a verified signature.
- Sandbox only. Snapshots can't be edited or deleted.

More detail: [`docs/architecture.md`](docs/architecture.md).

## Evals

33 written cases (main, edge, real freelancer dispute stories, adversarial, tracked projects), 2 runs each. Each run checks the decision, that every citation exists, that the action is one PayPal allows, that a settlement stays below the amount, and that injected text never reaches the buyer or PayPal.

| Model | All cases | Adversarial | Cost per court run | Time |
|---|---|---|---|---|
| Claude Haiku 5.5 (default) | 64/66 | 14/14 | $0.0045 | 21.4 s |
| GPT-6 Luna | 66/66 | 14/14 | $0.0016 | 12.6 s |

Both Haiku misses are one case: an unauthorised-payment claim it settled instead of refunding. Cases and full results: [`evals/`](evals/RESULTS.md).

## Limits

- PayPal sandbox only. It has not been run against live PayPal accounts.
- One user, no login. It runs on 127.0.0.1; don't expose it to a network.
- Gmail and Calendar are read only through a Zapier MCP server in managed mode.
- The ruling is a model's advice. Code checks it and you approve every action, but it can still be wrong.
- An email counts as approval only when the client approves outright, so some real approvals are missed.
- GitHub approvals count only from the accounts you name as the client's.
- The evals are written cases, not PayPal's real decisions.

## Run it

You need Node 22+, a PayPal sandbox app (US Business account, Invoicing enabled) and an OpenRouter or Anthropic key.

```bash
git clone https://github.com/VarunGitGood/clause.git && cd clause
npm install
cp .env.example .env   # fill in the values
npm run dev            # http://localhost:3100
```

- `npm run poller` adds live tracking (GitHub every 15 min, Gmail and Calendar daily).
- `npm run bot` sends verdicts to Telegram with one-tap approve.
- `npm run eval` runs the court on the eval cases (`evals/`) and writes `evals/RESULTS.md`.
- `/tour` replays a recorded case with no accounts. `DEMO_ONLY=1` serves only the tour.
- `npm run deploy:tour` builds the tour as a static site and deploys it to Cloudflare Workers (`wrangler.jsonc`).

## License

MIT
