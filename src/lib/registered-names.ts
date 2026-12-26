export const REGISTERED_NAMES_STORAGE_KEY = "visit-report-registered-names-v1";
export const MAX_REGISTERED_NAMES = 150;
export const MAX_REGISTERED_NAME_LENGTH = 100;
export const MAX_REGISTERED_NAME_VARIANTS = 600;

export type RegisteredNameEntry = { surname: string; givenName: string; legacyUnsplit?: boolean };

export function parseStoredRegisteredNames(value: unknown): RegisteredNameEntry[] {
  if (!Array.isArray(value)) return [];
  const entries: RegisteredNameEntry[] = [];
  for (const item of value) {
    if (typeof item === "string") {
      const parts = item.trim().split(/[\s　]+/).filter(Boolean);
      if (parts.length > 1) entries.push({ surname: parts[0], givenName: parts.slice(1).join("") });
      else if (parts[0]) entries.push({ surname: parts[0], givenName: "", legacyUnsplit: true });
      continue;
    }
    if (item && typeof item === "object" && "surname" in item && "givenName" in item) {
      const entry = item as { surname: unknown; givenName: unknown; legacyUnsplit?: unknown };
      if (typeof entry.surname === "string" && typeof entry.givenName === "string") {
        const surname = entry.surname.trim();
        const givenName = entry.givenName.trim();
        if (surname && surname.length <= MAX_REGISTERED_NAME_LENGTH && givenName.length <= MAX_REGISTERED_NAME_LENGTH) {
          entries.push({ surname, givenName, legacyUnsplit: entry.legacyUnsplit === true });
        }
      }
    }
  }
  return entries.slice(0, MAX_REGISTERED_NAMES);
}

export function expandRegisteredNames(entries: RegisteredNameEntry[]): string[] {
  const names: string[] = [];
  for (const { surname, givenName } of entries) {
    const family = surname.trim();
    const given = givenName.trim();
    if (!family) continue;
    const variants = given
      ? [`${family}${given}`, `${family} ${given}`, `${family}　${given}`]
      : [family];
    if ([...family].filter((character) => /[\p{L}\p{N}]/u.test(character)).length === 1) variants.push(family);
    names.push(...variants);
  }
  return [...new Set(names)];
}

export function validateRegisteredNames(value: unknown): string[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > MAX_REGISTERED_NAME_VARIANTS) return null;
  const names: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string" || entry.length > MAX_REGISTERED_NAME_LENGTH) return null;
    const name = entry.trim();
    if (name && !names.includes(name)) names.push(name);
  }
  return names;
}

export function readRegisteredNamesFromBrowser(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(REGISTERED_NAMES_STORAGE_KEY);
    return raw ? expandRegisteredNames(parseStoredRegisteredNames(JSON.parse(raw))) : [];
  } catch {
    return [];
  }
}
