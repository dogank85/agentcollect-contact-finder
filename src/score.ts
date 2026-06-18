import type {
  Candidate,
  Company,
  ScoredCandidate,
  SourceName,
} from "./types.js";
import type { Suppression } from "./suppress.js";
import {
  emailDomainMatchesCompany,
  isFreeEmailDomain,
  isGenericMailbox,
  localPartMatchesName,
  namesCompatible,
} from "./match.js";

// Confidence is DERIVED from evidence, never assigned by hand. Start at zero; the
// dominant lever is independent corroboration; every delta is recorded in `reasons` so
// the number is explainable. The constants are pinned (not tuned ad hoc) and calibrated
// so a single source cannot reach the 70 cutoff while two corroborating sources can.

export const THRESHOLD = 70;

const FIRST_SOURCE = 35;
const PER_EXTRA_SOURCE = 30;
const AUTHORITY_BONUS: Record<SourceName, number> = {
  registry: 10,
  listing: 5,
  enrichment: 0,
};
const SINGLE_SOURCE_CAP = 60; // one uncorroborated source can never be "usable" (< THRESHOLD)
const NAMELESS_CAP = 50; // a candidate with no decision-maker name can never clear 70

function rolePoints(role: string | undefined): { pts: number; label: string } {
  if (!role) return { pts: 0, label: "no role" };
  const r = role.toLowerCase();
  if (r.includes("registered agent")) return { pts: -20, label: "registered agent (not a decision-maker)" };
  if (r.includes("accounts payable") || r.includes("ap ")) return { pts: 15, label: "AP" };
  if (r.includes("owner") || r.includes("founder") || r.includes("president")) return { pts: 12, label: "owner/founder" };
  if (r.includes("cfo") || r.includes("finance")) return { pts: 10, label: "CFO/finance" };
  if (r.includes("manager") || r.includes("office")) return { pts: 5, label: "office manager" };
  return { pts: 0, label: `role "${role}"` };
}

/** Score one candidate from its claims. Pure and deterministic — the unit-tested core. */
export function scoreCandidate(candidate: Candidate, company: Company): { score: number; reasons: string[] } {
  const reasons: string[] = [];
  let score = 0;

  const sources = new Set(candidate.claims.map((c) => c.source));
  if (sources.size === 0) return { score: 0, reasons: ["no evidence"] };

  score += FIRST_SOURCE;
  const extra = sources.size - 1;
  if (extra > 0) {
    score += extra * PER_EXTRA_SOURCE;
    reasons.push(`${sources.size} independent sources corroborate (+${FIRST_SOURCE + extra * PER_EXTRA_SOURCE})`);
  } else {
    reasons.push(`single source (+${FIRST_SOURCE}, caps low by design)`);
  }

  const bestAuthority = Math.max(...[...sources].map((s) => AUTHORITY_BONUS[s]));
  if (bestAuthority > 0) {
    score += bestAuthority;
    reasons.push(`source authority +${bestAuthority}`);
  }

  const role = rolePoints(candidate.role);
  if (role.pts !== 0) {
    score += role.pts;
    reasons.push(`${role.label} (${role.pts > 0 ? "+" : ""}${role.pts})`);
  }

  if (candidate.email) {
    if (isFreeEmailDomain(candidate.email)) {
      score -= 20;
      reasons.push("free personal email — not a business contact (-20)");
    } else if (isGenericMailbox(candidate.email)) {
      score -= 15;
      reasons.push("generic mailbox, not a named person (-15)");
    } else if (emailDomainMatchesCompany(candidate.email, company.company_name)) {
      score += 15;
      reasons.push("email domain matches company (+15)");
    }
  }

  const conf = candidate.claims.find((c) => typeof c.providerConfidence === "number")?.providerConfidence;
  if (typeof conf === "number") {
    const nudge = Math.max(-8, Math.min(8, (conf - 60) / 5));
    score += nudge;
    reasons.push(`provider confidence ${conf} (${nudge >= 0 ? "+" : ""}${nudge.toFixed(1)})`);
  }

  // Invariant: corroboration is required to be usable. A single source is capped below
  // the threshold no matter how strong its role/email looks (enforced here, not just claimed).
  if (sources.size < 2 && score > SINGLE_SOURCE_CAP) {
    score = SINGLE_SOURCE_CAP;
    reasons.push(`single uncorroborated source — capped at ${SINGLE_SOURCE_CAP}`);
  }

  if (!candidate.name && score > NAMELESS_CAP) {
    score = NAMELESS_CAP;
    reasons.push(`no named decision-maker — capped at ${NAMELESS_CAP}`);
  }

  return { score: clamp(score), reasons };
}

/**
 * Pick the company's best candidate and classify it, applying the cannot-verify rules and
 * suppression. Honesty wins over a high number: a conflict or suppression forces review
 * regardless of points.
 */
export function classifyCompany(
  company: Company,
  candidates: Candidate[],
  suppression: Suppression,
): ScoredCandidate {
  if (candidates.length === 0) {
    return {
      claims: [],
      score: 0,
      needsReview: true,
      flavor: "nothing-found",
      reasons: ["no source returned a contact for this company"],
    };
  }

  // Conflict: two or more *named* candidates whose names are not compatible (genuinely
  // different people). We refuse to pick a winner.
  const namedDistinct = dedupeByName(candidates.filter((c) => c.name));
  if (namedDistinct.length >= 2) {
    const names = namedDistinct.map((c) => c.name).join(" vs ");
    const top = best(namedDistinct, company);
    return {
      ...top,
      score: Math.min(scoreCandidate(top, company).score, 40),
      needsReview: true,
      flavor: "conflict",
      reasons: [`conflict: sources name different people (${names}) — not resolved automatically`],
    };
  }

  const chosen = best(candidates, company);
  const { score, reasons } = scoreCandidate(chosen, company);

  // Name/email contradiction guard. If the chosen person has a personal email whose local
  // part names a DIFFERENT individual (e.g. a shared business phone pulled in someone else's
  // email), we must not present "John Smith <mary@…>" as a confident pairing — that is a
  // fabricated contact. Route to review instead.
  if (
    chosen.name &&
    chosen.email &&
    !isGenericMailbox(chosen.email) &&
    !localPartMatchesName(chosen.email, chosen.name)
  ) {
    return {
      ...chosen,
      score: Math.min(score, 40),
      needsReview: true,
      flavor: "conflict",
      reasons: [...reasons, "name and email appear to reference different people — withheld"],
    };
  }

  // Suppression check across EVERY contact value in the chosen candidate's claims — an
  // opt-out on any channel (even a non-selected one) must block the row.
  const allChannels = chosen.claims.flatMap((c) => [c.email, c.phone]);
  if (allChannels.some((v) => suppression.has(v))) {
    return {
      ...chosen,
      score,
      needsReview: true,
      flavor: "weak",
      reasons: [...reasons, "contact is on the suppression / opt-out list — withheld"],
    };
  }

  // Claims exist here (candidates non-empty), so a below-threshold result is "weak"
  // evidence — not "nothing-found", which is reserved for companies no source returned.
  const needsReview = score < THRESHOLD;
  const flavor = needsReview ? "weak" : undefined;
  if (needsReview) reasons.push(`below threshold ${THRESHOLD} → human review`);

  return { ...chosen, score, needsReview, flavor, reasons };
}

function best(candidates: Candidate[], company: Company): Candidate {
  return [...candidates].sort(
    (a, b) => scoreCandidate(b, company).score - scoreCandidate(a, company).score,
  )[0]!;
}

/** Collapse name-compatible candidates so "Sean Murphy"/"S. Murphy" don't read as a conflict. */
function dedupeByName(candidates: Candidate[]): Candidate[] {
  const out: Candidate[] = [];
  for (const c of candidates) {
    if (!out.some((o) => o.name && c.name && namesCompatible(o.name, c.name))) {
      out.push(c);
    }
  }
  return out;
}

const clamp = (n: number): number => Math.max(0, Math.min(100, Math.round(n)));
