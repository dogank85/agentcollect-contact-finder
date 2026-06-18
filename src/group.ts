import type { Candidate, Claim, SourceName } from "./types.js";
import { localPartMatchesName, namesCompatible, normalize, normalizePhone } from "./match.js";

// Group a company's raw claims into candidate identities. The rule is GATED — claims
// merge only on real evidence of being the same person, never by "they're for the same
// company so glue them together". That gate is what prevents a name-less email from
// fabricating corroboration for an unrelated registry name.

const AUTHORITY: Record<SourceName, number> = { registry: 3, listing: 2, enrichment: 1 };

export function groupClaims(claims: Claim[]): Candidate[] {
  if (claims.length === 0) return [];

  const candidates: Candidate[] = [];

  // Pass 1: seed/merge claims that carry a name, in source-authority order so the
  // authoritative name wins as the candidate's primary identity.
  const named = claims
    .filter((c) => c.name)
    .sort((a, b) => AUTHORITY[b.source] - AUTHORITY[a.source]);
  for (const claim of named) {
    // Two NAMED claims merge only when their names are compatible — never on a shared key
    // alone. A shared business phone does not make two different-named people the same
    // person, and merging them would erase a conflict and fabricate a contact.
    const match = candidates.find(
      (cand) => cand.name && namesCompatible(cand.name, claim.name!),
    );
    if (match) match.claims.push(claim);
    else candidates.push({ name: claim.name, claims: [claim] }); // set name now: pass 2 reads it
  }

  // Pass 2: attach name-less contact claims (email/phone only) ONLY when a real link
  // exists — a shared phone/email key, or an email whose local part matches the name.
  // No link → it becomes its own (weak, name-less) candidate; it can be emitted but can
  // never inflate a named candidate's confidence.
  const nameless = claims.filter((c) => !c.name);
  for (const claim of nameless) {
    const match = candidates.find(
      (cand) =>
        sharesStrongKey(cand, claim) ||
        (cand.name && claim.email && localPartMatchesName(claim.email, cand.name)),
    );
    if (match) match.claims.push(claim);
    else candidates.push({ claims: [claim] });
  }

  for (const cand of candidates) hydrate(cand);
  return candidates;
}

/** Two claims share a strong key when they assert the same email or phone. */
function sharesStrongKey(cand: Candidate, claim: Claim): boolean {
  return cand.claims.some(
    (c) =>
      (!!c.email && !!claim.email && normalize(c.email) === normalize(claim.email)) ||
      (!!c.phone && !!claim.phone && normalizePhone(c.phone) === normalizePhone(claim.phone)),
  );
}

/** Fill a candidate's aggregate fields from its claims, preferring authoritative sources. */
function hydrate(cand: Candidate): void {
  const byAuthority = [...cand.claims].sort(
    (a, b) => AUTHORITY[b.source] - AUTHORITY[a.source],
  );
  cand.name = byAuthority.find((c) => c.name)?.name;
  cand.role = byAuthority.find((c) => c.role)?.role;
  cand.email = byAuthority.find((c) => c.email)?.email;
  cand.phone = byAuthority.find((c) => c.phone)?.phone;
}
