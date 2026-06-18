import { readFileSync } from "node:fs";
import { normalize, normalizePhone } from "./match.js";

// Opt-out / suppression. A real collections system must honor "do not contact" requests;
// this is the minimal hook for it. Any suppressed email/phone is never emitted — the row
// is routed to human review instead. (The shipped list is empty so the demo run stays
// honest; the behavior is proven by a unit test.)

export interface Suppression {
  has(value: string | undefined): boolean;
}

export function loadSuppression(path: string): Suppression {
  const raw = JSON.parse(readFileSync(path, "utf8")) as {
    emails?: string[];
    phones?: string[];
  };
  return makeSuppression(raw.emails ?? [], raw.phones ?? []);
}

export function makeSuppression(emails: string[], phones: string[]): Suppression {
  const set = new Set<string>([
    ...emails.map(normalize),
    ...phones.map(normalizePhone),
  ]);
  return {
    has(value) {
      if (!value) return false;
      const isPhone = /\d/.test(value) && !value.includes("@");
      const key = isPhone ? normalizePhone(value) : normalize(value);
      return set.has(key);
    },
  };
}
