import ar from "./locales/ar.json";
import fr from "./locales/fr.json";
import en from "./locales/en.json";
import { DEFAULT_LOCALE, isSupportedLocale, LocaleCode } from "./locales";

const BUNDLES: Record<LocaleCode, any> = { ar, fr, en };

/**
 * Looks up "namespace.key" (e.g. "errors.SLOT_UNAVAILABLE") in the given
 * locale. Arabic is the source/primary locale (see docs/ARCHITECTURE.md and
 * locales.ts) — if a key is missing in the requested locale, or the locale
 * isn't recognized, this falls back to Arabic rather than to English.
 */
export function t(key: string, locale: string = DEFAULT_LOCALE): string {
  const resolvedLocale = isSupportedLocale(locale) ? locale : DEFAULT_LOCALE;
  const value = resolveKey(BUNDLES[resolvedLocale], key) ?? resolveKey(BUNDLES[DEFAULT_LOCALE], key);
  return value ?? key;
}

function resolveKey(bundle: any, key: string): string | undefined {
  return key.split(".").reduce((node, part) => node?.[part], bundle);
}
