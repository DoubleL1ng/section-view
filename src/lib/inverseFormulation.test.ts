import { describe, expect, it } from "vitest";
import {
  analyzeIngredientFormula,
  gaussianEliminationSolve,
  solveInverseFormulation,
} from "./inverseFormulation";
import type { IngredientMassFraction } from "../types/inverseFormulation";

function ingredient(
  id: string,
  formula: string,
  selectedSymbols: string[],
): IngredientMassFraction {
  const analysis = analyzeIngredientFormula(formula, selectedSymbols);

  if (analysis.unsupportedSymbols.length > 0) {
    throw new Error(`Unsupported symbols: ${analysis.unsupportedSymbols.join(",")}`);
  }

  return {
    id,
    formula: analysis.normalizedExpression,
    massFractionsBySymbol: analysis.massFractionsBySymbol,
  };
}

describe("gaussian solver", () => {
  it("detects singular matrix", () => {
    const result = gaussianEliminationSolve(
      [
        [1, 2],
        [2, 4],
      ],
      [3, 6],
    );

    expect(result.ok).toBe(false);
    expect(result.reason).toBe("singular-matrix");
  });
});

describe("inverse formulation solver", () => {
  it("solves Fe/C/O scenario from C anchor mass", () => {
    const selectedSymbols = ["Fe", "C", "O"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 68, C: 5, O: 27 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
        ingredient("raw-3", "C", selectedSymbols),
      ],
      anchorIngredientId: "raw-3",
      anchorMass: 10,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") {
      return;
    }

    expect(result.ingredientMasses["raw-3"]).toBeCloseTo(10, 8);
    expect(result.ingredientMasses["raw-1"]).toBeGreaterThan(0);
    expect(result.ingredientMasses["raw-2"]).toBeGreaterThan(0);

    const solvedTotalMass = Object.values(result.ingredientMasses).reduce(
      (sum, value) => sum + value,
      0,
    );
    expect(solvedTotalMass).toBeCloseTo(200, 6);

    expect(result.achievedWtPercentBySymbol.Fe).toBeCloseTo(68, 6);
    expect(result.achievedWtPercentBySymbol.C).toBeCloseTo(5, 6);
    expect(result.achievedWtPercentBySymbol.O).toBeCloseTo(27, 6);
  });

  it("supports composite anchor ingredient with exclusive reference element", () => {
    const selectedSymbols = ["Fe", "C", "O"];
    const parseSymbols = ["Fe", "C", "O", "H"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 68, C: 5, O: 27 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", parseSymbols),
        ingredient("raw-2", "FeO", parseSymbols),
        ingredient("raw-3", "C12H14", parseSymbols),
      ],
      anchorIngredientId: "raw-3",
      anchorMass: 10,
    });

    expect(result.status).toBe("success");
    if (result.status !== "success") {
      return;
    }

    expect(result.ingredientMasses["raw-3"]).toBeCloseTo(10, 8);
    expect(result.achievedWtPercentBySymbol.Fe).toBeCloseTo(68, 6);
    expect(result.achievedWtPercentBySymbol.C).toBeCloseTo(5, 6);
    expect(result.achievedWtPercentBySymbol.O).toBeCloseTo(27, 6);
  });

  it("fails when anchor has no exclusive reference element", () => {
    const selectedSymbols = ["Fe", "O"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 70, O: 30 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
      ],
      anchorIngredientId: "raw-1",
      anchorMass: 10,
    });

    expect(result.status).toBe("invalid-input");
    expect(result.message).toContain("独占至少一个目标元素");
  });

  it("fails when target element coverage is missing", () => {
    const selectedSymbols = ["Fe", "C", "O", "Si"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 40, C: 10, O: 30, Si: 20 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
        ingredient("raw-3", "C", selectedSymbols),
      ],
      anchorIngredientId: "raw-3",
      anchorMass: 10,
    });

    expect(result.status).toBe("no-solution");
  });

  it("fails when solving requires negative mass", () => {
    const selectedSymbols = ["Fe", "C", "O"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 40, C: 10, O: 50 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
        ingredient("raw-3", "C", selectedSymbols),
      ],
      anchorIngredientId: "raw-3",
      anchorMass: 10,
    });

    expect(result.status).toBe("negative-solution");
  });

  it("accepts non-square setup within ingredient limit", () => {
    const selectedSymbols = ["Fe", "C", "O"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 68, C: 5, O: 27 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
        ingredient("raw-3", "O2", selectedSymbols),
        ingredient("raw-4", "C", selectedSymbols),
      ],
      anchorIngredientId: "raw-4",
      anchorMass: 10,
    });

    expect(result.status).toBe("success");
  });

  it("rejects ingredient count above five", () => {
    const selectedSymbols = ["Fe", "C", "O"];
    const result = solveInverseFormulation({
      selectedSymbols,
      targetWtPercentBySymbol: { Fe: 68, C: 5, O: 27 },
      ingredients: [
        ingredient("raw-1", "Fe2O3", selectedSymbols),
        ingredient("raw-2", "FeO", selectedSymbols),
        ingredient("raw-3", "Fe", selectedSymbols),
        ingredient("raw-4", "O2", selectedSymbols),
        ingredient("raw-5", "CO", selectedSymbols),
        ingredient("raw-6", "C", selectedSymbols),
      ],
      anchorIngredientId: "raw-6",
      anchorMass: 10,
    });

    expect(result.status).toBe("invalid-input");
  });
});

