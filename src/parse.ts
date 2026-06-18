import { readFileSync } from "node:fs";
import type { Company } from "./types.js";

/**
 * Parse the input CSV into Company rows. The file is tiny and trusted (our own client
 * data), so a minimal hand-rolled parser is enough — no CSV library. The one wrinkle is
 * the quoted address field, which contains commas, so we handle simple double-quoting.
 */
export function parseCompanies(csvPath: string): Company[] {
  const text = readFileSync(csvPath, "utf8").trim();
  const lines = text.split(/\r?\n/);
  lines.shift(); // header: company_name,mailing_address

  return lines
    .filter((line) => line.trim().length > 0)
    .map((line) => {
      const [company_name, mailing_address] = splitCsvRow(line);
      return { company_name, mailing_address };
    });
}

/** Split a 2-column row, honoring a double-quoted second field that contains commas. */
function splitCsvRow(line: string): [string, string] {
  const firstComma = line.indexOf(",");
  const name = line.slice(0, firstComma).trim();
  let rest = line.slice(firstComma + 1).trim();
  if (rest.startsWith('"') && rest.endsWith('"')) {
    rest = rest.slice(1, -1);
  }
  return [name, rest];
}
