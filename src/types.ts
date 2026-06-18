// Core data model. The shape mirrors the philosophy: we keep raw per-source *claims*
// separate until scoring, so provenance and corroboration fall out of the data naturally
// rather than being bolted on.

export type SourceName = "registry" | "listing" | "enrichment";

export interface Company {
  company_name: string;
  mailing_address: string;
}

/**
 * One atomic assertion from one provider about one company. Claims are never mutated or
 * silently merged — they are the unit of evidence and the audit trail.
 */
export interface Claim {
  source: SourceName;
  name?: string;
  role?: string;
  email?: string;
  phone?: string;
  sourceUrl: string;
  providerConfidence?: number; // enrichment only; a nudge, never the final score
}

/** Claims grouped into a single person. See group.ts for the (gated) grouping rules. */
export interface Candidate {
  name?: string;
  role?: string;
  email?: string;
  phone?: string;
  claims: Claim[];
}

export type CannotVerifyFlavor = "nothing-found" | "conflict" | "weak";

export interface ScoredCandidate extends Candidate {
  score: number; // 0-100, derived from the claims
  needsReview: boolean;
  reasons: string[]; // human-readable trace of every scoring decision
  flavor?: CannotVerifyFlavor; // set when this is a cannot-verify outcome
}

/** One piece of provenance carried through to the output. */
export interface Evidence {
  source: SourceName;
  field: string;
  value: string;
  sourceUrl: string;
}

/** The required output contract (6 fields) + an evidence array for inspectable provenance. */
export interface OutputRow {
  company_name: string;
  contact_name: string;
  contact_role: string;
  contact_email_or_phone: string;
  confidence_score: number;
  source: string; // comma-joined contributing providers, derived from surviving claims
  needs_human_review: boolean;
  evidence: Evidence[];
}
