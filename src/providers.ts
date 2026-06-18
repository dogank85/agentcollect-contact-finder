import { readFileSync } from "node:fs";
import type { Claim, Company, SourceName } from "./types.js";

// The mock fixture mirrors three independent, individually-fallible production sources:
// a business registry, a web/maps listing, and an email/phone enrichment provider.
// In production these would be real API clients; here they are canned lookups. We do NOT
// build a provider-abstraction layer — that would be over-engineering for canned mocks.

interface RawSource {
  name?: string | null;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  provider_confidence?: number;
  source_url: string;
}
type RawResponses = Record<string, Partial<Record<SourceName, RawSource>>>;

const SOURCES: SourceName[] = ["registry", "listing", "enrichment"];

export function loadProviders(mockPath: string): (company: Company) => Claim[] {
  const responses = JSON.parse(readFileSync(mockPath, "utf8")) as RawResponses;

  return (company: Company): Claim[] => {
    const entry = responses[company.company_name];
    if (!entry) return []; // company entirely absent → "nothing-found" downstream

    const claims: Claim[] = [];
    for (const source of SOURCES) {
      const raw = entry[source];
      if (!raw) continue; // provider absent for this company → not-found from that source
      if (!raw.source_url) continue; // provenance is mandatory — drop any claim we cannot attribute

      // A provider can return null fields; carry only the non-null ones, but always keep
      // the claim if it asserts anything, so its source_url survives as provenance.
      const claim: Claim = { source, sourceUrl: raw.source_url };
      if (raw.name) claim.name = raw.name;
      if (raw.role) claim.role = raw.role;
      if (raw.email) claim.email = raw.email;
      if (raw.phone) claim.phone = raw.phone;
      if (typeof raw.provider_confidence === "number") {
        claim.providerConfidence = raw.provider_confidence;
      }

      const assertsSomething =
        claim.name || claim.role || claim.email || claim.phone;
      if (assertsSomething) claims.push(claim);
    }
    return claims;
  };
}
