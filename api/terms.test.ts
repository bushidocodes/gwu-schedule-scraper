import { describe, expect, it } from "vitest";
import { getTerms } from "./terms.ts";

// Format cases for isValidTermId live in src/utils.test.ts. This file checks
// that the validator stays aligned with the ids getTerms() publishes.

describe("getTerms", () => {
  it("includes terms for the current year", () => {
    const currentYear = new Date().getFullYear();
    const ids = getTerms().map((t) => t.id);
    expect(ids).toContain(`${currentYear}01`);
    expect(ids).toContain(`${currentYear}02`);
    expect(ids).toContain(`${currentYear}03`);
  });

  it("includes terms one year before and two years after the current year", () => {
    const currentYear = new Date().getFullYear();
    const ids = getTerms().map((t) => t.id);
    expect(ids).toContain(`${currentYear - 1}01`);
    expect(ids).toContain(`${currentYear + 2}03`);
  });

  it("returns terms in reverse chronological order", () => {
    const terms = getTerms();
    for (let i = 1; i < terms.length; i++) {
      expect(terms[i - 1].id >= terms[i].id).toBe(true);
    }
  });

  it("returns 12 terms covering a 4-year window", () => {
    expect(getTerms()).toHaveLength(12);
  });

  it("includes correct labels", () => {
    const currentYear = new Date().getFullYear();
    const term = getTerms().find((t) => t.id === `${currentYear}01`);
    expect(term?.label).toBe(`Spring ${currentYear}`);
  });

  it("re-exports isValidTermId from src/utils — import still resolves", async () => {
    // Smoke-test the re-export path so a future refactor doesn't silently break it.
    const { isValidTermId } = await import("./terms.ts");
    expect(isValidTermId("202601")).toBe(true);
    expect(isValidTermId("bad")).toBe(false);
  });

  it("isValidTermId accepts only the ids getTerms publishes", async () => {
    const { isValidTermId } = await import("./terms.ts");
    const published = new Set(getTerms().map((term) => term.id));
    const currentYear = new Date().getFullYear();

    for (const id of published) {
      expect(isValidTermId(id)).toBe(true);
    }

    for (const year of [0, currentYear - 2, currentYear + 3, 9999]) {
      for (const code of ["01", "02", "03"]) {
        const id = String(year).padStart(4, "0") + code;
        expect(published.has(id)).toBe(false);
        expect(isValidTermId(id)).toBe(false);
      }
    }
  });
});
