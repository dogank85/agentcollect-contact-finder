# Contact Finder

Given a CSV of small businesses (`company_name`, `mailing_address`), find the right
**decision-maker** to contact about an unpaid invoice — and treat *"cannot verify"* as a
first-class result, because in collections a confident **wrong** contact is a compliance
and brand event, not just bad data.

This is the Stage-B slice for the challenge. The Stage-A plan is in
[`PLAN.md`](./PLAN.md), committed before this code (and before reading the clarifications).

## Process evidence

- Loom: https://www.loom.com/share/3a9429fba3a94cca9ff108e29b738971
- Stage A plan was committed first in `2c40d5a` before reading clarifications or writing solution code.

## Run it

```bash
npm install
npm test      # 15 targeted tests on the scoring + grouping core
npm start     # runs the pipeline against the mock providers
```

`npm start` prints a table and writes [`output.json`](./output.json) — one row per company.

## How it works

```
data/companies.csv
   └─ parse ─→ providers (3 mocked sources) ─→ group ─→ score/classify ─→ suppress ─→ emit
```

- **providers** — queries three independent, individually-fallible mock sources (a business
  registry, a web/maps listing, an email/phone enrichment API) and returns raw *claims*.
  Claims are kept separate, with their `source_url`, so confidence and provenance fall out
  of the data instead of being assigned by hand.
- **group** — merges a company's claims into candidate people, but only on real evidence
  (shared email/phone, shared surname, or an email whose local-part matches the name). It
  never glues unrelated claims together to manufacture agreement (see *fabrication guard*).
- **score / classify** — derives a 0–100 confidence, dominated by independent corroboration,
  and picks the best candidate. A conflict, suppression, or thin evidence forces human review
  regardless of the number.
- **emit** — outputs the six required fields plus an `evidence[]` array; **blanks the contact
  channel on any row that needs review** so an unverified contact is never emitted.

### Output fields
`contact_name`, `contact_role`, `contact_email_or_phone`, `confidence_score` (0–100),
`source` (which mock providers backed it), `needs_human_review`. Plus `evidence[]` — every
value traced to a `source_url`.

### Confidence (explainable, not a vibe)
Starts at 0 and earns points; every delta is recorded in each row's `evidence`/reasons.
Corroboration is the dominant lever (`+35` first source, `+30` each additional independent
source). Modifiers: source authority (registry > listing > enrichment), role match
(AP > owner > CFO > office manager; **registered agent is penalized — not a decision-maker**),
and an entity-match proxy (email domain matching the company `+15`, generic mailbox `−15`,
free personal email `−20`). **A single source is hard-capped below the 70 cutoff** — this is
enforced in code, not just a calibration, so corroboration is *required* to be "usable."

Selection is corroboration-first: among candidates, the highest confidence wins, and the role
ranking (AP-first) acts as a modifier within that. So a well-corroborated owner can outrank a
single-source AP contact — deliberate, because precision matters more than role rank here.

### "Cannot verify" — three honest shapes
- **nothing found** — no source returned anything (12 of the 30 sample rows).
- **found, no named decision-maker** — a business phone/generic mailbox but no person.
- **low confidence / conflict** — e.g. *Coastal Breeze* names two different people; we flag
  it and pick no winner.

All route to human review. On the sample data: **8 usable, 22 routed to review** — a high
review rate on genuinely hard rows is the intended, precision-first outcome. (For example,
*Ironclad* has registry "Robert Kowalski" and listing "Bob Kowalski" with no shared key
between them; rather than guess they are the same person, it routes to review — abstaining
beats fabricating.)

## How the clarifications changed the build (plan → adaptation)

`PLAN.md` was written blind. After reading `CLARIFICATIONS.md` + the mocks, these changed:

1. **Hard cutoff = 70.** The plan deferred exact cutoffs as a question; the clarifications
   pin 70. `< 70` → contact channel blanked + `needs_human_review = true`.
2. **AP-first role priority.** The clarifications rank `AP manager > owner/founder > CFO >
   office manager`. The plan named these roles but didn't rank them; the scorer now encodes
   the ranking (and demotes "Registered Agent", which the mock data contains for Northgate).
3. **Opt-out / suppression** (`mocks/suppression.json` + `suppress.ts`). The clarifications
   require it; the blind plan missed it. Shipped empty so this demo stays honest; the
   mechanism is proven by a unit test.
4. **Email-domain ↔ company-name match replaces address-match.** The plan intended to tie a
   contact to *this address*, but the mock providers return **no address** — so the entity
   signal became email-domain↔company matching plus generic/personal-mailbox detection.

**Silent clarifications** (the challenge says silence is itself a signal): no CRM/prior-account
data was specified → treated as cold discovery; no output cadence specified → batch file.

## Privacy / compliance
US B2B only; business-role contacts only — no personal/home data, no guessed/pattern emails;
free personal-email domains are penalized as non-business. Identity is never inferred from
protected characteristics. Every emitted value is attributable to a `source_url`; nothing is
fabricated, and an unverified contact is withheld rather than guessed.

## Known limitations (honest scope)
The CSV parser is intentionally minimal for this fixture — it handles a simple double-quoted
address field but not escaped quotes, quoted first columns, or Unicode-aware name folding.
Real data would need a proper CSV parser and `libphonenumber`-grade phone parsing; those are
boundary-hardening, not core logic, so they're out of scope for the slice.

## Deliberately not built
No real network calls or scraping (mocks only). No provider-abstraction framework, config
threshold engine, retry/caching, or CRM — the problem doesn't need them, and a small honest
slice that handles "cannot verify" well is the point.
