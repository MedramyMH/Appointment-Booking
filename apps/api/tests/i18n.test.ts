import { describe, it, expect } from "vitest";
import { t } from "../src/i18n/t";
import { DEFAULT_LOCALE, LOCALES, directionFor } from "../src/i18n/locales";

describe("i18n", () => {
  it("Arabic is the platform's default/principal locale", () => {
    expect(DEFAULT_LOCALE).toBe("ar");
    expect(Object.keys(LOCALES)[0]).toBe("ar");
  });

  it("Arabic is flagged as right-to-left", () => {
    expect(directionFor("ar")).toBe("rtl");
    expect(directionFor("fr")).toBe("ltr");
    expect(directionFor("en")).toBe("ltr");
  });

  it("resolves a key in Arabic by default when no locale is passed", () => {
    expect(t("errors.SLOT_UNAVAILABLE")).toBe(
      "عذرًا، تم حجز هذا الموعد للتو من قبل عميل آخر. يرجى اختيار وقت آخر."
    );
  });

  it("resolves the same key correctly in French and English", () => {
    expect(t("nav.dashboard", "fr")).toBe("Tableau de bord");
    expect(t("nav.dashboard", "en")).toBe("Dashboard");
  });

  it("falls back to Arabic (not English) for an unsupported/unrecognized locale", () => {
    expect(t("nav.dashboard", "es")).toBe(t("nav.dashboard", "ar"));
  });

  it("has identical key coverage across all three locale files (no missing translations)", () => {
    const ar = require("../src/i18n/locales/ar.json");
    const fr = require("../src/i18n/locales/fr.json");
    const en = require("../src/i18n/locales/en.json");
    const flatten = (obj: any, prefix = ""): string[] =>
      Object.entries(obj).flatMap(([k, v]) =>
        typeof v === "object" ? flatten(v, `${prefix}${k}.`) : [`${prefix}${k}`]
      );
    const arKeys = flatten(ar).sort();
    expect(flatten(fr).sort()).toEqual(arKeys);
    expect(flatten(en).sort()).toEqual(arKeys);
  });
});
