# PLAN.md — Contact Finder

> Committed before reading CLARIFICATIONS.md or writing solution code.

## Architecture

A small pipeline, one pass per input company:

1. **Parse** the CSV into `{ company_name, mailing_address }`.
2. **Gather** — query several contact sources for that company. Each source returns zero or more
   *raw claims*: "source X says person P holds role R, with email/phone C, for this company." I keep
   every claim with its source attached and **do not merge them yet** — merging early throws away the
   trail I need for both confidence and auditability.
3. **Group** claims that refer to the same person into a single candidate.
4. **Score** each candidate by how well *independent* sources corroborate it (details below).
5. **Classify** the best candidate per company into one of three tiers: usable / needs-human-review /
   abstain.
6. **Emit** one row per input company.

About five small modules (parse, sources, grouping, scoring, CLI). No provider framework, no database,
no config layer — the problem doesn't need them and that would be over-engineering.

## Sources & strategy

No single source covers small businesses well, so I'd combine sources of different *authority* and
*failure modes* and use cross-source agreement as the confidence signal:

- **Government / registry filings** (secretary-of-state business records, registered-agent data):
  high authority, names the legal owner/officer. Fails when filings are stale, or list a registered-agent
  attorney rather than the person who actually pays bills.
- **Commercial data / business directories**: decent role + email/phone coverage. Fails on stale data,
  generic `info@` addresses, and entity ambiguity (same name, different business).
- **Company website / web search**: can surface a named owner and a direct email. Fails when the SMB has
  no real web presence (common), and scraped values are hard to verify.
- **Maps / local business listings**: good for a main phone and for confirming the business exists at
  *this* address. Rarely yields a named decision-maker.

**Strategy:** anchor identity on the authoritative sources, then treat the rest as corroboration.
Agreement between independent sources is what earns confidence; a lone source stays low.

One trap I'd guard against: corroboration is only meaningful if the sources are *actually*
independent. Two commercial providers that both resold the same scraped website (e.g. a generic
`info@` address) look like agreement but are really one origin wearing two hats — a false
corroborator that inflates confidence precisely when the underlying data is bad. So I'd track each
claim's *origin*, not just the provider that delivered it, and decline to count multiple derivatives
of the same origin as independent agreement.

## Quality

**Dedupe.** Normalize before comparing: lowercase, strip punctuation and entity suffixes
(LLC, Inc, Co), collapse whitespace — on company names, person names, emails, and phones. A shared
**email or phone** across sources is the strongest dedup key; a name match alone is the weakest.

**Candidate-identity grouping** (the genuinely hard part). I group claims into one candidate when they
share a strong key (same email/phone) or a normalized-name match *plus* the same role. I deliberately
keep this conservative: "John Smith" and "J. Smith" are treated as the same person only when a
corroborating key (shared email, or same role at the same company) supports it — otherwise I keep them
separate and treat the disagreement as a possible conflict. Merging two different people is worse than
leaving them split.

**Confidence score (0–100), corroboration-first.** Start low and earn points:
- **Corroboration is the dominant lever** — the score climbs with each *independent* source that agrees
  on the same candidate. A single uncorroborated source is capped in the low band by design.
- **Source authority** modifier: registry > commercial > scrape.
- **Role match** modifier: a decision-maker (owner / CFO / AP manager) outscores a generic employee.
- **Entity match-strength** modifier: does the contact tie to *this* company at *this* address, or a
  same-named business elsewhere? Weak match drags the score down.

Every point is explainable from the underlying claims — the number is evidence, not a vibe.
Illustratively (exact cutoffs are a thing I'd want to pin down — see the questions below): a single
uncorroborated source caps around 25 (abstain); two independent sources agreeing lands around 65
(human-review); an authoritative registry plus commercial corroboration on a named owner with a
strong address match reaches ~85 (usable).

**Provenance.** Because I keep the raw claims, the output's `source` and `confidence_score` are
*derived* from real evidence, not assigned by hand. Each emitted contact can show which source(s) backed
which field.

**"Cannot verify" is a first-class result, in three distinct shapes:**
1. **Nothing found** — no source returned anyone.
2. **Conflict** — sources disagree (e.g., two different owners). I do **not** silently pick a winner.
3. **Weak** — found, but a single low-authority source with no corroboration.

All three route to human review; the shape is recorded so the reviewer knows *why*.

**False-positive risk is the central danger.** In collections, a confident *wrong* contact means
contacting the wrong party about a debt — a legal and brand event, not a data blemish. The system is
tuned to prefer abstaining over guessing.

## Privacy / compliance

This is regulated, not generic data hygiene:

- Contacting the wrong party about a debt is treated seriously by collections law. To be precise:
  the **FDCPA** governs *consumer* debt, and this is **B2B commercial** collection — so the binding
  constraints here are more state-level collection law, the client's contractual terms, and brand
  risk than the FDCPA itself. But the FDCPA's core principle — don't disclose a debt to the wrong
  third party — is the right operating standard regardless. Phone/SMS outreach also carries **TCPA**
  considerations that email does not.
- **I will:** return only business-role contacts, for the legitimate purpose of collecting a real owed
  debt; keep every value traceable to a source; prefer withholding + flagging over emitting when uncertain.
- **I will not:** return personal/home contact data; fabricate or guess-pattern emails
  (`firstname@domain`); present unverifiable values as confident.
- I'd want explicit **data-retention** limits on discovered contacts and confirmation of the
  legitimate-purpose / consent basis per jurisdiction before any outreach.

## Clarifying questions

These are my three sharpest. Until answered, I'd build to the stated defaults — and the answers would
tighten my human-review threshold, output contract, and channel priority.

1. **What's the acceptable false-positive tolerance — how costly is a *wrong* contact vs a *missed* one?**
   - *Why it matters:* it sets the entire precision-vs-recall balance and the human-review cutoff. In
     collections a wrong contact can be a compliance incident, so the cost asymmetry drives the whole design.
   - *Default assumption:* wrong is far worse than missed — precision-first; conservative threshold; abstain when uncertain.
   - *What changes if answered:* the band cutoffs and how aggressively I emit vs route to a human. A higher
     tolerance would let me surface more low-confidence candidates instead of abstaining.

2. **What downstream system consumes this output, and in what format/cadence?**
   - *Why it matters:* it determines output shape (one-off batch file vs API/stream), required field
     encoding, and the error-handling contract.
   - *Default assumption:* a batch job emitting a CSV/JSON file, one row per input company, with the
     specified fields.
   - *What changes if answered:* idempotency/retry/streaming concerns and the schema if it feeds a live
     dialer or email sequencer rather than an analyst's review queue.

3. **What do we already know about these accounts — any prior contact attempts, payment history, or
   existing enrichment in a CRM?**
   - *Why it matters:* it decides whether this is cold greenfield discovery or *reconciliation* against
     data we already hold. That changes the dedup target (I'd dedupe against our own records, not just
     across external sources) and lets me avoid re-contacting or contradicting a known-good contact.
   - *Default assumption:* cold — only the CSV, no prior data; discover from scratch and dedupe across
     sources only.
   - *What changes if answered:* if prior data exists, I'd reconcile against it first (treating a
     known-good contact as a high-authority source), prioritize accounts with no existing contact, and
     never silently overwrite an already-verified record.

---

*Scope note: I focused on the language-agnostic Contact Finder and deliberately did not attempt the
legacy Laravel `tickets/` challenge.*
