import { describe, expect, it } from "vitest";
import type { Claim, Company } from "./types.js";
import { groupClaims } from "./group.js";
import { classifyCompany, scoreCandidate, THRESHOLD } from "./score.js";
import { makeSuppression } from "./suppress.js";

// Tests target the philosophy, not coverage for its own sake: corroboration earns
// confidence, weak/conflicting/suppressed evidence forces abstention, and grouping never
// fabricates corroboration. Fixtures are hand-built so each rule is isolated.

const company = (name: string): Company => ({ company_name: name, mailing_address: "n/a" });
const claim = (c: Partial<Claim> & { source: Claim["source"] }): Claim => ({
  sourceUrl: `mock://${c.source}/test`,
  ...c,
});
const NONE = makeSuppression([], []);

describe("scoring", () => {
  it("1. two independent sources agreeing on a named owner clear the threshold", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner" }),
      claim({ source: "enrichment", email: "karen@bayviewauto.com", providerConfidence: 78 }),
    ]);
    const result = classifyCompany(company("Bayview Auto Repair"), candidates, NONE);
    expect(result.score).toBeGreaterThanOrEqual(THRESHOLD);
    expect(result.needsReview).toBe(false);
  });

  it("2. a single weak source (generic mailbox, low confidence) stays in review", () => {
    const candidates = groupClaims([
      claim({ source: "enrichment", email: "contact@summitpest.io", providerConfidence: 38 }),
    ]);
    const result = classifyCompany(company("Summit Pest Control"), candidates, NONE);
    expect(result.score).toBeLessThan(THRESHOLD);
    expect(result.needsReview).toBe(true);
  });

  it("3. conflicting names are flagged, never silently resolved", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Tina Alvarez", role: "Manager" }),
      claim({ source: "listing", name: "Marcus Webb", phone: "+1-941-555-0146" }),
    ]);
    const result = classifyCompany(company("Coastal Breeze Pool Service"), candidates, NONE);
    expect(result.flavor).toBe("conflict");
    expect(result.needsReview).toBe(true);
  });

  it("4. a generic mailbox scores well below a company-domain match (entity-match proxy)", () => {
    const co = company("Cedar Ridge Plumbing LLC");
    const twoSource = [claim({ source: "registry" }), claim({ source: "listing" })];
    const generic = scoreCandidate(
      { claims: twoSource, name: "Dan Ortega", role: "Owner", email: "info@somewhere.com" },
      co,
    ).score;
    const matched = scoreCandidate(
      { claims: twoSource, name: "Dan Ortega", role: "Owner", email: "dan@cedarridgeplumbing.com" },
      co,
    ).score;
    expect(matched - generic).toBeGreaterThanOrEqual(25);
  });

  it("5. a registered agent is not treated as a decision-maker", () => {
    const co = company("Northgate HVAC Services");
    const agent = scoreCandidate(
      { claims: [claim({ source: "registry" })], name: "Thomas Reed", role: "Registered Agent" },
      co,
    ).score;
    const owner = scoreCandidate(
      { claims: [claim({ source: "registry" })], name: "Thomas Reed", role: "Owner" },
      co,
    ).score;
    expect(agent).toBeLessThan(THRESHOLD);
    expect(agent).toBeLessThan(owner);
  });

  it("6. a suppressed (opt-out) contact is withheld and routed to review", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner" }),
      claim({ source: "enrichment", email: "karen@bayviewauto.com", providerConfidence: 78 }),
    ]);
    const suppression = makeSuppression(["karen@bayviewauto.com"], []);
    const result = classifyCompany(company("Bayview Auto Repair"), candidates, suppression);
    expect(result.needsReview).toBe(true);
    expect(result.reasons.join(" ")).toMatch(/suppression|opt-out/i);
  });

  it("10. a single source cannot reach the threshold, even with AP role + a company-domain email", () => {
    // The dangerous case: one registry claim that looks strong on every axis but is uncorroborated.
    const candidates = groupClaims([
      claim({ source: "registry", name: "Alice Park", role: "Accounts Payable", email: "alice@acmeplumbing.com" }),
    ]);
    const result = classifyCompany(company("Acme Plumbing LLC"), candidates, NONE);
    expect(result.score).toBeLessThan(THRESHOLD);
    expect(result.needsReview).toBe(true);
  });
});

describe("grouping", () => {
  it("7. attaches a name-matching email and merges initial-prefix name variants", () => {
    // name-less email whose local part matches the registry name → one candidate
    const merged = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner" }),
      claim({ source: "enrichment", email: "karen@bayviewauto.com" }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]!.email).toBe("karen@bayviewauto.com");

    // "Sean Murphy" / "S. Murphy" collapse via initial-prefix — no nickname dictionary
    const murphy = groupClaims([
      claim({ source: "registry", name: "Sean Murphy", role: "Owner" }),
      claim({ source: "listing", name: "S. Murphy", phone: "+1-508-555-0160" }),
    ]);
    expect(murphy).toHaveLength(1);
  });

  it("8. fabrication guard: a non-matching name-less email never fabricates corroboration", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner" }),
      claim({ source: "enrichment", email: "josh@bayviewauto.com" }),
    ]);
    expect(candidates.length).toBe(2); // NOT merged

    const result = classifyCompany(company("Bayview Auto Repair"), candidates, NONE);
    expect(result.name).toBe("Karen Liu"); // the named candidate is chosen
    expect(result.score).toBeLessThan(THRESHOLD); // but stays single-source → review
    expect(result.needsReview).toBe(true);
  });

  it("9. same surname, different first names are NOT merged into one contact", () => {
    // John Smith (owner) and Mary Smith (AP) are different people; merging on surname would
    // emit John's name with Mary's phone — a fabricated contact. They must split → conflict.
    const candidates = groupClaims([
      claim({ source: "registry", name: "John Smith", role: "Owner" }),
      claim({ source: "listing", name: "Mary Smith", role: "Accounts Payable", phone: "+1-555-0100" }),
    ]);
    expect(candidates).toHaveLength(2);
    const result = classifyCompany(company("Smith & Co"), candidates, NONE);
    expect(result.flavor).toBe("conflict");
    expect(result.needsReview).toBe(true);
  });

  it("11. suppression blocks a candidate even when the opt-out is on the non-selected channel", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner", phone: "+1-253-555-0192" }),
      claim({ source: "enrichment", email: "karen@bayviewauto.com" }),
    ]);
    // email would be the emitted channel; suppress only the phone
    const suppression = makeSuppression([], ["+1-253-555-0192"]);
    const result = classifyCompany(company("Bayview Auto Repair"), candidates, suppression);
    expect(result.needsReview).toBe(true);
  });

  it("12. phone numbers with and without a leading country code corroborate", () => {
    const candidates = groupClaims([
      claim({ source: "listing", name: "Dana Reed", phone: "402-555-0148" }),
      claim({ source: "enrichment", email: "dana@example.com", phone: "+1-402-555-0148" }),
    ]);
    expect(candidates).toHaveLength(1); // merged via normalized phone, despite the "+1"
  });

  it("13. a surname-only email local part does NOT attach to a different person", () => {
    // mary.smith@ must not glue onto "John Smith" just because they share the surname.
    const candidates = groupClaims([
      claim({ source: "registry", name: "John Smith", role: "Owner" }),
      claim({ source: "enrichment", email: "mary.smith@smithplumbing.com" }),
    ]);
    expect(candidates).toHaveLength(2); // not merged
  });

  it("14. a shared phone cannot pair a name with a contradicting personal email", () => {
    // John shares a business phone with an enrichment record carrying mary@ — the phone
    // corroborates the business, but emitting "John <mary@>" would be fabricated.
    const candidates = groupClaims([
      claim({ source: "registry", name: "John Smith", role: "Owner", phone: "+1-555-0100" }),
      claim({ source: "enrichment", email: "mary@acmeplumbing.com", phone: "+1-555-0100" }),
    ]);
    const result = classifyCompany(company("Acme Plumbing LLC"), candidates, NONE);
    expect(result.needsReview).toBe(true);
    expect(result.flavor).toBe("conflict");
  });

  it("15. suppression blocks even a non-hydrated alternate channel in the claims", () => {
    const candidates = groupClaims([
      claim({ source: "registry", name: "Karen Liu", role: "Owner", email: "karen@bayviewauto.com" }),
      claim({ source: "listing", name: "Karen Liu", phone: "+1-253-555-0192" }),
    ]);
    const suppression = makeSuppression([], ["+1-253-555-0192"]);
    const result = classifyCompany(company("Bayview Auto Repair"), candidates, suppression);
    expect(result.needsReview).toBe(true);
  });
});
