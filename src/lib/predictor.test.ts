import { describe, expect, it } from "vitest";
import { calculateGlobalComposition, parseFormulaExpression } from "./chemistry";
import {
  predictFormulaCandidates,
  predictFormulaCandidatesDetailed,
} from "./predictor";

describe("formula predictor", () => {
  it("returns full-coverage predictions above probability threshold", () => {
    const selected = ["Fe", "O"];
    const global = calculateGlobalComposition(selected, {
      Fe: 70,
      O: 30,
    });

    const predictions = predictFormulaCandidates(global, selected, {
      minProbability: 60,
      maxResults: 10,
    });

    expect(predictions.length).toBeGreaterThan(0);
    expect(predictions.length).toBeLessThanOrEqual(10);
    expect(predictions.every((item) => item.coverage === 100)).toBe(true);
    expect(predictions.every((item) => item.score > 60)).toBe(true);
  });

  it("builds pair predictions whose union fully covers selected symbols", () => {
    const selected = ["Fe", "O", "Si"];
    const global = calculateGlobalComposition(selected, {
      Fe: 55.845,
      O: 47.997,
      Si: 28.085,
    });

    const predictions = predictFormulaCandidates(global, selected, {
      customFormulas: ["FeO", "SiO2"],
      minProbability: 60,
      maxResults: 10,
    });

    const pairPrediction = predictions.find((item) => item.mode === "pair");
    expect(pairPrediction).toBeTruthy();

    const parsed = parseFormulaExpression(pairPrediction?.expression ?? "");
    const symbols = Object.keys(parsed.counts).sort();

    expect(symbols).toEqual([...selected].sort());
  });

  it("accepts valid custom formulas and skips invalid ones", () => {
    const selected = ["Fe", "O", "Si"];
    const global = calculateGlobalComposition(selected, {
      Fe: 111.69,
      O: 63.996,
      Si: 28.085,
    });

    const predictionBundle = predictFormulaCandidatesDetailed(global, selected, {
      customFormulas: ["FeSiO3", "Bad+", "NaCl", "FeSiO3"],
      minProbability: 60,
      maxResults: 10,
    });

    expect(predictionBundle.diagnostics.acceptedCustomFormulas).toContain("FeSiO3");
    expect(
      predictionBundle.diagnostics.skippedCustomFormulas.some(
        (item) => item.formula === "Bad+",
      ),
    ).toBe(true);
    expect(
      predictionBundle.diagnostics.skippedCustomFormulas.some(
        (item) => item.formula === "NaCl",
      ),
    ).toBe(true);
  });

  it("does not predict symbols outside active composition", () => {
    const selected = ["Fe", "O", "Si"];
    const global = calculateGlobalComposition(selected, {
      Fe: 70,
      O: 30,
      Si: 0,
    });

    const predictions = predictFormulaCandidates(global, selected, {
      minProbability: 60,
      maxResults: 10,
    });
    const activeSymbolSet = new Set(["Fe", "O"]);

    expect(predictions.length).toBeGreaterThan(0);

    for (const prediction of predictions) {
      const parsed = parseFormulaExpression(prediction.expression);
      const symbols = Object.keys(parsed.counts);

      expect(symbols.every((symbol) => activeSymbolSet.has(symbol))).toBe(true);
    }
  });
});

