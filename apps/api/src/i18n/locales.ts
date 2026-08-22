export type LocaleCode = "ar" | "fr" | "en";

export interface LocaleMeta {
  code: LocaleCode;
  label: string;
  nativeLabel: string;
  direction: "rtl" | "ltr";
}

/**
 * Arabic is the platform's principal/default locale — it is the source
 * locale that all translation keys are authored in first, the default for
 * new businesses and new users, and the fallback when a requested key is
 * missing in another locale. French and English are supported alongside it
 * per spec §31. Order here also drives display order in the Settings UI.
 */
export const LOCALES: Record<LocaleCode, LocaleMeta> = {
  ar: { code: "ar", label: "Arabic", nativeLabel: "العربية", direction: "rtl" },
  fr: { code: "fr", label: "French", nativeLabel: "Français", direction: "ltr" },
  en: { code: "en", label: "English", nativeLabel: "English", direction: "ltr" },
};

export const DEFAULT_LOCALE: LocaleCode = "ar";

export function isSupportedLocale(value: string): value is LocaleCode {
  return value in LOCALES;
}

export function directionFor(locale: string): "rtl" | "ltr" {
  return isSupportedLocale(locale) ? LOCALES[locale].direction : "ltr";
}
