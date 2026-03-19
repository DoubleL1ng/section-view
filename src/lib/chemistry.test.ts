import { describe, expect, it } from "vitest";
import { ELEMENT_LIST } from "../data/elements";
import {
  buildTernaryPoints,
  calculateGlobalComposition,
  combinationCount,
  generateTernaryCombinations,
  massMapFromAtomicPercent,
  massMapFromWeightPercent,
  mergeMassMaps,
  parseFormula,
  parseFormulaExpression,
  splitCompoundMass,
} from "./chemistry";

describe("element database", () => {
  it("contains exactly 118 elements", () => {
    expect(ELEMENT_LIST).toHaveLength(118);
  });
});

describe("formula parser", () => {
  it("parses Fe2O3 with correct stoichiometry", () => {
    const parsed = parseFormula("Fe2O3");
    expect(parsed.counts.Fe).toBe(2);
    expect(parsed.counts.O).toBe(3);
    expect(parsed.molarMass).toBeCloseTo(159.687, 3);
  });

  it("rejects unsupported syntax", () => {
    expect(() => parseFormula("Fe2O3x")).toThrow();
    expect(() => parseFormula("2FeO")).toThrow();
    expect(() => parseFormula("")).toThrow();
  });

  it("parses expression with + and coefficients", () => {
    const parsed = parseFormulaExpression("2Fe2O3+3FeO");
    expect(parsed.counts.Fe).toBe(7);
    expect(parsed.counts.O).toBe(9);
    expect(parsed.terms).toHaveLength(2);
    expect(parsed.molarMass).toBeGreaterThan(0);
  });
});

describe("compound mass split", () => {
  it("conserves total mass when splitting a compound", () => {
    const split = splitCompoundMass("Fe2O3", 100);
    const total = split.rows.reduce((sum, row) => sum + row.mass, 0);

    expect(total).toBeCloseTo(100, 8);
  });

  it("conserves total mass when splitting expression mass", () => {
    const split = splitCompoundMass("2Fe2O3+3FeO", 123.456);
    const total = split.rows.reduce((sum, row) => sum + row.mass, 0);

    expect(total).toBeCloseTo(123.456, 8);
  });
});

describe("input mode conversion", () => {
  it("converts wt% to mass map with total mass", () => {
    const masses = massMapFromWeightPercent(
      ["Fe", "O", "Si"],
      { Fe: 58, O: 30, Si: 12 },
      200,
    );

    expect(masses.Fe).toBeCloseTo(116, 8);
    expect(masses.O).toBeCloseTo(60, 8);
    expect(masses.Si).toBeCloseTo(24, 8);
  });

  it("converts at% to mass map with total mass", () => {
    const masses = massMapFromAtomicPercent(
      ["Fe", "O"],
      { Fe: 1, O: 2 },
      100,
    );
    const total = masses.Fe + masses.O;
    const result = calculateGlobalComposition(["Fe", "O"], masses);
    const feAt = result.rows.find((row) => row.symbol === "Fe")?.atPercent ?? 0;
    const oAt = result.rows.find((row) => row.symbol === "O")?.atPercent ?? 0;

    expect(total).toBeCloseTo(100, 8);
    expect(feAt).toBeCloseTo(33.3333, 3);
    expect(oAt).toBeCloseTo(66.6667, 3);
  });

  it("merges mass maps by accumulation", () => {
    const merged = mergeMassMaps(
      { Fe: 10, O: 5 },
      { Fe: 2, O: 3, Si: 4 },
    );

    expect(merged.Fe).toBeCloseTo(12, 8);
    expect(merged.O).toBeCloseTo(8, 8);
    expect(merged.Si).toBeCloseTo(4, 8);
  });
});

describe("global composition", () => {
  it("computes wt% and at% that both sum to 100", () => {
    const result = calculateGlobalComposition(
      ["Fe", "O", "Si"],
      { Fe: 58, O: 30, Si: 12 },
    );

    const wtSum = result.rows.reduce((sum, row) => sum + row.wtPercent, 0);
    const atSum = result.rows.reduce((sum, row) => sum + row.atPercent, 0);

    expect(result.totalMass).toBeCloseTo(100, 8);
    expect(wtSum).toBeCloseTo(100, 8);
    expect(atSum).toBeCloseTo(100, 8);
  });
});

describe("ternary matrix", () => {
  it("produces C(N,3) combinations", () => {
    expect(combinationCount(3)).toBe(1);
    expect(combinationCount(4)).toBe(4);
    expect(combinationCount(5)).toBe(10);

    const combos = generateTernaryCombinations(["Fe", "O", "Si", "Mg"]);
    expect(combos).toHaveLength(4);
  });

  it("uses local normalization and keeps each point at 100%", () => {
    const global = calculateGlobalComposition(
      ["Fe", "O", "Si", "Mg"],
      { Fe: 58, O: 30, Si: 12, Mg: 5 },
    );
    const combos = generateTernaryCombinations(["Fe", "O", "Si", "Mg"]);
    const points = buildTernaryPoints(combos, global);

    for (const point of points) {
      const sum = point.localAtPercent[0] + point.localAtPercent[1] + point.localAtPercent[2];
      expect(sum).toBeCloseTo(100, 8);
    }
  });
});


