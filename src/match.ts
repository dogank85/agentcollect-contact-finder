// Pure string-matching helpers shared by grouping and scoring. These encode the
// "honest match" rules: how we decide two names are the same person, whether an email
// genuinely belongs to a named person, and whether an email is a real business contact.
// Kept deliberately simple (token logic, no fuzzy-distance library, no nickname
// dictionary) — robustness here comes from being conservative, not clever.

const ENTITY_SUFFIXES = new Set([
  "llc", "inc", "co", "corp", "ltd", "group", "company", "services", "service",
]);
const NAME_TITLES = new Set(["dr", "mr", "mrs", "ms", "prof"]);
const GENERIC_MAILBOXES = new Set([
  "info", "office", "sales", "contact", "admin", "support", "hello", "team",
]);
const FREE_EMAIL_DOMAINS = new Set([
  "gmail.com", "yahoo.com", "outlook.com", "hotmail.com", "aol.com", "icloud.com",
]);

export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Meaningful name tokens: lowercased, punctuation/titles/parentheticals stripped. */
export function nameTokens(name: string): string[] {
  return normalize(name)
    .split(" ")
    .filter((t) => t.length > 0 && !NAME_TITLES.has(t));
}

/** Company name tokens with entity suffixes (LLC, Inc, Co…) removed. */
export function companyTokens(company: string): string[] {
  return normalize(company)
    .split(" ")
    .filter((t) => t.length > 1 && !ENTITY_SUFFIXES.has(t));
}

function surname(name: string): string | undefined {
  const t = nameTokens(name);
  return t.length > 0 ? t[t.length - 1] : undefined;
}

/**
 * Are two names plausibly the SAME person? Conservative by design: the full normalized
 * names match, or one is an initial-prefix of the other (Sean / S. Murphy). A shared
 * surname alone is deliberately NOT enough — "John Smith" and "Mary Smith" are different
 * people, and merging them on surname would let us emit one person's name with another's
 * phone (a fabricated contact). Genuine nickname variants (Robert / Bob) that share no key
 * therefore stay separate and surface as a conflict — the honest, precision-first outcome,
 * since distinguishing them would require a nickname dictionary we refuse to hardcode.
 */
export function namesCompatible(a: string, b: string): boolean {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (ta.length === 0 || tb.length === 0) return false;
  if (ta.join(" ") === tb.join(" ")) return true;

  // initial-prefix: "s" matches "sean" when the other tokens already align
  return initialPrefixMatch(ta, tb) || initialPrefixMatch(tb, ta);
}

function initialPrefixMatch(short: string[], long: string[]): boolean {
  if (short.length !== long.length) return false;
  return short.every((tok, i) => {
    const other = long[i]!;
    return tok === other || (tok.length === 1 && other.startsWith(tok));
  });
}

const localPart = (email: string): string => email.split("@")[0]?.toLowerCase() ?? "";
const domainPart = (email: string): string => email.split("@")[1]?.toLowerCase() ?? "";

/** Canonical US phone: digits only, with a leading country-code 1 stripped, so that
 * "+1-402-555-0148" and "402-555-0148" compare equal (for both grouping and suppression). */
export function normalizePhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  return digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
}

/**
 * Does a name-less email genuinely belong to this named person? Matches a full name token
 * (karen ↔ Karen Liu) OR the first-initial+surname form (a.brooks ↔ Angela Brooks). A
 * plain substring check would wrongly reject "a.brooks", so we tokenize the local part.
 * A non-match means we must NOT merge — the guard against fabricated corroboration.
 */
export function localPartMatchesName(email: string, name: string): boolean {
  const local = localPart(email);
  const localTokens = local.split(/[^a-z]+/).filter(Boolean);
  const tokens = nameTokens(name);
  if (localTokens.length === 0 || tokens.length === 0) return false;

  const first = tokens[0]!;
  const last = surname(name);

  // The GIVEN name appears in full (karen ↔ Karen Liu). A bare surname is deliberately NOT
  // enough — "mary.smith" must not match "John Smith" (same family/company, different person).
  if (first.length > 1 && localTokens.includes(first)) return true;

  // first-initial + surname together (a.brooks ↔ Angela Brooks; g.whitfield ↔ George Whitfield)
  return (
    !!last &&
    last.length > 1 &&
    localTokens.includes(last) &&
    localTokens.includes(first[0]!)
  );
}

export function isGenericMailbox(email: string): boolean {
  return GENERIC_MAILBOXES.has(localPart(email));
}

export function isFreeEmailDomain(email: string): boolean {
  return FREE_EMAIL_DOMAINS.has(domainPart(email));
}

/** Does the email domain plausibly belong to this company? (entity-match proxy, since
 * the mock providers carry no address to match against). Requires a *distinctive* company
 * token (length ≥ 5) so a short generic word like "auto" or "co" can't earn the bonus. */
export function emailDomainMatchesCompany(email: string, company: string): boolean {
  const domain = domainPart(email).replace(/\.[a-z]+$/, ""); // drop TLD
  const tokens = companyTokens(company).filter((t) => t.length >= 5);
  return tokens.some((t) => domain.includes(t));
}
