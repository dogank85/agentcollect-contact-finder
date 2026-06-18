import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { parseCompanies } from "./parse.js";
import { loadProviders } from "./providers.js";
import { groupClaims } from "./group.js";
import { classifyCompany } from "./score.js";
import { loadSuppression } from "./suppress.js";
import { toOutputRow, printTable } from "./emit.js";

// CLI entry point. The pipeline reads like the plan:
//   parse → gather claims (providers) → group → score/classify → suppress → emit
// One pass per company; deterministic; no network.

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function main(): void {
  const companies = parseCompanies(resolve(root, "data/companies.csv"));
  const lookup = loadProviders(resolve(root, "mocks/enrichment_responses.json"));
  const suppression = loadSuppression(resolve(root, "mocks/suppression.json"));

  const rows = companies.map((company) => {
    const claims = lookup(company);
    const candidates = groupClaims(claims);
    const scored = classifyCompany(company, candidates, suppression);
    return toOutputRow(company, scored);
  });

  printTable(rows);
  const outPath = resolve(root, "output.json");
  writeFileSync(outPath, JSON.stringify(rows, null, 2) + "\n");
  console.log(`\nWrote ${rows.length} rows to ${outPath}`);
}

main();
