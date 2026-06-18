import type { Company, Evidence, OutputRow, ScoredCandidate } from "./types.js";

// Turn a scored candidate into the required output contract. The key honesty rule lives
// here: when a row needs review, the actual contact channel is blanked — we never emit a
// contact we are not confident in. The name/role are kept (with provenance) to help the
// human reviewer, but the email/phone they would be contacted on is withheld.

export function toOutputRow(company: Company, scored: ScoredCandidate): OutputRow {
  const evidence = buildEvidence(scored);
  const sources = [...new Set(scored.claims.map((c) => c.source))].join(", ");
  const channel = scored.email ?? scored.phone ?? "";

  return {
    company_name: company.company_name,
    contact_name: scored.name ?? "",
    contact_role: scored.role ?? "",
    contact_email_or_phone: scored.needsReview ? "" : channel,
    confidence_score: scored.score,
    source: sources,
    needs_human_review: scored.needsReview,
    evidence,
  };
}

/** Every field we surface traces back to a specific source claim and its source_url. */
function buildEvidence(scored: ScoredCandidate): Evidence[] {
  const out: Evidence[] = [];
  for (const c of scored.claims) {
    for (const field of ["name", "role", "email", "phone"] as const) {
      const value = c[field];
      if (value) out.push({ source: c.source, field, value, sourceUrl: c.sourceUrl });
    }
  }
  return out;
}

/** A compact console table for the demo run — humans read this, output.json feeds machines. */
export function printTable(rows: OutputRow[]): void {
  const fmt = (r: OutputRow) =>
    [
      r.company_name.padEnd(30).slice(0, 30),
      String(r.confidence_score).padStart(3),
      r.needs_human_review ? "REVIEW" : "  OK  ",
      (r.contact_name || "—").padEnd(18).slice(0, 18),
      r.contact_email_or_phone || (r.needs_human_review ? `(${reviewReason(r)})` : "—"),
    ].join("  ");

  console.log(
    ["COMPANY".padEnd(30), "CNF", "STATUS", "CONTACT".padEnd(18), "CHANNEL / WHY"].join("  "),
  );
  console.log("-".repeat(96));
  for (const r of rows) console.log(fmt(r));

  const usable = rows.filter((r) => !r.needs_human_review).length;
  console.log("-".repeat(96));
  console.log(`${rows.length} companies · ${usable} usable · ${rows.length - usable} routed to human review`);
}

function reviewReason(r: OutputRow): string {
  if (r.evidence.length === 0) return "nothing found";
  if (!r.contact_name) return "found, no named decision-maker";
  return "low confidence";
}
