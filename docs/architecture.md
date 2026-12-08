# Architecture

Clause turns a signed contract into a project, and watches the places the work happens. It keeps what it sees as append-only snapshots. If the client disputes a payment, the case is built from those snapshots.

```mermaid
flowchart TD
  C["Signed contract<br/>(PDF or text)"] -->|"Claude extracts the milestones,<br/>you confirm, Start tracking"| P["Project<br/>one PayPal invoice and one GitHub label per milestone"]
  P --> S["Sources (code, read-only)<br/>GitHub REST + MCP · Gmail + Calendar via Zapier MCP · PayPal MCP"]
  S -->|"poller: repo every 15 min (ETags),<br/>mail and calendar daily, and on Sync now"| SN[("evidence_snapshots<br/>append-only, hash-chained")]
  SN --> ST["Milestone states (code)<br/>open → in progress → delivered → accepted → paid"]
  SN --> PM["Proof Map per milestone (code)<br/>tiers A–D, what PayPal needs"]
  D["PayPal dispute"] -->|"linked by invoice or payer"| K["Case file<br/>snapshots + one live refresh"]
  SN --> K
  K --> CL["Clerk (LLM)<br/>labels what each item proves"]
  CL --> CPM["Proof Map (code)"]
  CPM --> DEF["Defense (LLM)"]
  CPM --> CLA["Claimant (LLM)"]
  DEF --> J["Judge (LLM)<br/>FIGHT / SETTLE / ACCEPT"]
  CLA --> J
  J --> G{"Guardrails (code)"}
  G -->|"rejected: one retry"| J
  G --> A["You approve: web app or Telegram"]
  A --> X["Executor (code, no LLM)"]
  X --> PP["PayPal<br/>provide-evidence · make-offer · accept-claim"]
```

## Who does what

| Step | Done by | File |
|---|---|---|
| Read the contract into milestones | Claude, then your confirm | `src/lib/contract/` |
| Invoices, labels, dispute actions | Plain code, after a confirm, audited | `src/lib/contract/plan.ts`, `src/lib/github-labels.ts`, `src/lib/court/execute.ts` |
| Fetch evidence (GitHub, Gmail, Calendar, PayPal) | Plain code with fixed queries | `src/lib/sources/`, `src/lib/tracking/` |
| Tier each item (A–D) and who wrote it | Plain code | `src/lib/tracking/case.ts`, `src/lib/sources/*.ts` |
| Label what an item helps prove | The clerk (LLM) | `src/lib/court/` |
| Decide whether the proof is enough | Plain code | `src/lib/court/proof.ts` |
| Argue and rule | Defense, claimant, judge (LLMs) | `src/lib/court/` |
| Check the ruling | Plain code | `src/lib/court/guardrails.ts` |

No model holds a write tool or writes a search query.

## Fail closed

When a check can't pass, Clause leaves the source out or refuses. It never falls back to something weaker.

- **Zapier.** The server must be in managed mode with exactly Gmail Find Email and Google Calendar Find Events, plus Zapier's three schema helpers by name. With any other action or agentic tool, Clause skips Zapier for that case and says why (`src/lib/sources/zapier.ts`). Calls past `ZAPIER_TASK_BUDGET` are refused.
- **GitHub.** No reader token means no GitHub. The MCP server gets `X-MCP-Readonly: true` and exactly 14 read tools. Labels use a separate token that can only write issues.
- **Models.** On OpenRouter, every call requires a zero-data-retention provider that doesn't train on prompts. If a model has none, the call fails.
- **Rulings.** A verdict that cites an unknown evidence id, picks an action PayPal doesn't allow, settles at or above the amount, or fights without the Proof Map is rejected. It gets one retry, then it is not executed.
- **Writes.** Nothing goes to PayPal without your approval. Approving from Telegram runs the same guardrails and executor as the web app. A payment reminder is drafted by the model, shown to you to edit, and sent only when you confirm it.
- **Requests.** The app has no login, so it runs on 127.0.0.1 and refuses requests for any other host (DNS rebinding) and state-changing requests sent by another site (`src/proxy.ts`).
- **Webhook.** A PayPal webhook delivery counts only when PayPal's verify endpoint confirms its signature (`PAYPAL_WEBHOOK_ID`) and it was sent in the last 5 minutes. Each event id is processed once; a replay is ignored.
- **Hosted demo.** `DEMO_ONLY=1` refuses to start if any credential is set. It serves only `/tour`, and `/api/*` returns 404.

## The hash chain

Every poll writes what it saw to `evidence_snapshots` (`src/lib/tracking/snapshots.ts`), one row per record: a PR with its reviews, a release, who can open the repo, an email, an event.

- **Only changes.** A row is written only when the record changed since its last snapshot (same `sha256` of the raw JSON, same milestone: skipped).
- **Append-only.** SQLite triggers refuse `UPDATE` and `DELETE` on the table (`src/lib/db.ts`).
- **Chained.** Each row stores `sha256` (its raw record) and `prev_hash`, the hash of the row before it. Its `hash` is sha256 over `prev_hash` and its own fields. Changing or removing any row breaks every hash after it.
- **Checked.** `verifySnapshots()` walks the whole chain and reports the first broken row.

When a repo is deleted or made private, the snapshots stay. The project timeline records "Repository unavailable since <date>", and the case still cites what was captured.

The tour's replay (`fixtures/demo/`) is one of these streams with every name, address, id and SHA scrubbed. The chain is rehashed.

## Milestone states

Derived from the snapshots each time they change (`src/lib/tracking/state.ts`):

```mermaid
stateDiagram-v2
  [*] --> open
  open --> in_progress: a marked PR is opened
  in_progress --> delivered: the first marked PR is merged, or a marked release is published, while the client can open the repo
  open --> delivered: a marked release is published
  delivered --> accepted: the client's account approves or merges the PR, or the client emails an explicit approval
  delivered --> paid: the invoice is paid
  accepted --> paid: the invoice is paid
  delivered --> disputed: a dispute names the invoice
  accepted --> disputed
  paid --> disputed
```

- **Marked** means the PR has the milestone's label (`M2 · Landing page`), or `[M2]` in its title. A release is marked by `M<n>` in its tag or title, or by a title equal to the milestone's name.
- A merge the client can't see (a private repo the client isn't on) leaves the milestone **in progress**, with the reason shown. Access that ended after delivery still counts: the client could open the work when it was delivered.
- Later marked PRs after the first merge are follow-ups; they never move the delivery.
- **The client's account** is the GitHub account you name on the confirm screen. Only its reviews and merges count as the client's. Any other collaborator's approval shows as "collaborator approval (unverified)" at tier D and proves nothing.
- **An explicit approval** is a sentence in the client's own email that approves outright. A negation, a question, a condition, a future, an instruction, quoted text, a "Re:" subject or a calendar reply approves nothing.
- Each change goes on the project timeline: `"Landing page and store" is now delivered: PR #2 merged`.
