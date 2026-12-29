// Columns that may say who someone is. They start unticked when a dashboard is promoted, and a person decides. These are
// guesses from a column's name and its values, so the screen shows every column, and not only these. Pure.
import type { ColumnProfile } from './types';

const PEOPLE = 'customer|client|member|user|patient|employee|person|people|contact|student|applicant|passenger|guest|subscriber|owner|account_?holder|co_?applicant';
/** By name: what it is of, and why it may say who someone is. Names are compared in words: "firstName" is "first_name". */
const BY_NAME: readonly [RegExp, string][] = [
  [/(^|_)e_?mails?(_|$)/, 'an email address'],
  [/(^|_)(phone|mobile|cell|telephone|fax)(_?(no|num|number))?(_|$)/, 'a phone number'],
  [/(^|_)(ssn|social_security|passport|national_id|tax_?id|tin|nino|aadhaar|pan_(no|number)|driv(er|ing)s?_licen[cs]e|licen[cs]e_(no|num|number))(_|$)/, 'an official ID'],
  [/(^|_)(iban|card_?(no|num|number)|account_?(no|num|number)|routing_?(no|num|number))(_|$)/, 'a bank or card number'],
  [/(^|_)(first|last|full|middle|given|family|maiden|nick|display|legal)_?name(_|$)|(^|_)surname(_|$)|^name$/, "a person's name"],
  [new RegExp(`^(?:.*_)?(${PEOPLE})s?_?names?$`), "a person's name"],
  [new RegExp(`^(?:.*_)?(${PEOPLE})s?_?(id|no|num|number|key|uuid|guid)$`), 'an ID of a person'],
  [/^(user_?name|login|handle|twitter|linkedin|instagram)$/, 'an account name'],
  [/(^|_)(birth_?(date|day)|date_of_birth|dob|born)(_|$)/, 'a date of birth'],
  [/(^|_)(street|address(_?(line)?_?\d)?|addr(ess)?_?\d|postal_address|home_address)$/, 'an address'],
  [/(^|_)(ip|ip_?addr(ess)?|mac_?address|device_?id|cookie_?id|imei)(_|$)/, 'an address of a device'],
  [/(^|_)(gps|lat_?(long|lng)|geo_?location)(_|$)/, 'an exact place'],
];
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const PHONE = /^\+\d[\d\s().-]{7,}\d$|^\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}$/;
const SSN = /^\d{3}-\d{2}-\d{4}$/;

const words = (name: string) => name.replace(/([a-z\d])([A-Z])/g, '$1_$2').replace(/[^A-Za-z\d]+/g, '_').replace(/^_|_$/g, '').toLowerCase();

/** What it may hold about a person ("an email address"), or null when nothing suggests it. */
export function mayIdentify(c: Pick<ColumnProfile, 'name' | 'min' | 'max' | 'top' | 'personal'>): string | null {
  const name = words(c.name), named = BY_NAME.find(([re]) => re.test(name));
  if (named) return named[1];
  const seen = [c.min, c.max, ...(c.top ?? []).map((t) => t.value)].filter((v): v is string => !!v).map((v) => v.trim());
  if (seen.some((v) => EMAIL.test(v))) return 'an email address';
  if (seen.some((v) => SSN.test(v))) return 'an official ID';
  if (seen.some((v) => PHONE.test(v))) return 'a phone number';
  return c.personal ? 'about one person' : null;
}

type Named = { name: string; personal?: unknown };
/** The columns that may say who someone is, with why. `kept`: the same columns as stored, where someone was told so when they promoted it. */
export function personalIn(columns: readonly Pick<ColumnProfile, 'name' | 'min' | 'max' | 'top' | 'personal'>[], kept: readonly Named[] = []): Map<string, string> {
  const told = new Set(kept.filter((c) => c.personal).map((c) => c.name));
  return new Map(columns.flatMap((c) => { const why = mayIdentify(c) ?? (told.has(c.name) ? 'about one person' : null); return why ? [[c.name, why] as const] : []; }));
}
/** The personal columns among those left out. */
export const leftOutPersonal = <C extends Named>(leftOut: readonly C[]): C[] => leftOut.filter((c) => c.personal || mayIdentify({ ...c, personal: undefined }));
/** Columns that stay out of a Data Product: ones unticked at Promote, and ones a post-join trim already dropped. */
export function recordedLeftOut(
  profile: readonly Pick<ColumnProfile, 'name' | 'min' | 'max' | 'top' | 'personal'>[],
  chosen: readonly string[],
  trimmed: readonly { name: string; personal?: true }[] = [],
): { name: string; personal?: true }[] {
  const names = new Set(chosen);
  const fromPromote = profile.filter((c) => !names.has(c.name)).map((c) => ({ name: c.name, ...(mayIdentify(c) || c.personal ? { personal: true as const } : {}) }));
  const seen = new Set([...names, ...fromPromote.map((c) => c.name)]), extra: { name: string; personal?: true }[] = [];
  for (const c of trimmed) {
    if (seen.has(c.name)) continue;
    seen.add(c.name);
    extra.push({ name: c.name, ...(c.personal || mayIdentify({ name: c.name }) ? { personal: true as const } : {}) });
  }
  return [...fromPromote, ...extra];
}
