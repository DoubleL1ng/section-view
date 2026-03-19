import { COMMON_COMPOUNDS } from "../data/commonCompounds";
import { parseFormulaExpression, roundTo } from "./chemistry";
import type { FormulaPrediction, GlobalCompositionResult } from "../types/chemistry";

type FractionMap = Record<string, number>;

type CandidateSourceType = "common" | "custom";

interface CandidateSource {
  formula: string;
  category: string;
  weight: number;
  source: CandidateSourceType;
  counts: Record<string, number>;
}

interface ParsedCandidate {
  formula: string;
  category: string;
  weight: number;
  source: CandidateSourceType;
  symbols: string[];
  fractions: FractionMap;
}

export interface PredictionOptions {
  customFormulas?: string[];
  maxResults?: number;
  minProbability?: number;
}

export interface SkippedCustomFormula {
  formula: string;
  reason: string;
}

export interface PredictionDiagnostics {
  activeSymbols: string[];
  acceptedCustomFormulas: string[];
  skippedCustomFormulas: SkippedCustomFormula[];
}

export interface PredictionBundle {
  predictions: FormulaPrediction[];
  diagnostics: PredictionDiagnostics;
}

interface CandidateBuildResult {
  candidates: ParsedCandidate[];
  acceptedCustomFormulas: string[];
  skippedCustomFormulas: SkippedCustomFormula[];
}

const DEFAULT_MAX_RESULTS = 10;
const DEFAULT_MIN_PROBABILITY = 60;

const CATEGORY_LABEL: Record<string, string> = {
  oxide: "氧化物",
  silicate: "硅酸盐",
  carbonate: "碳酸盐",
  sulfide: "硫化物",
  halide: "卤化物",
  custom: "用户输入",
};

function buildInputAtFractions(globalResult: GlobalCompositionResult): FractionMap {
  const result: FractionMap = {};
  const rows = globalResult.rows.filter((row) => row.moles > 0);
  const totalMoles = rows.reduce((sum, row) => sum + row.moles, 0);

  if (totalMoles <= 0) {
    return result;
  }

  for (const row of rows) {
    result[row.symbol] = row.moles / totalMoles;
  }

  return result;
}

function meanAbsError(keys: string[], left: FractionMap, right: FractionMap): number {
  if (keys.length === 0) {
    return 1;
  }

  const sum = keys.reduce(
    (acc, key) => acc + Math.abs((left[key] ?? 0) - (right[key] ?? 0)),
    0,
  );
  return sum / keys.length;
}

function isFullCoverage(symbols: string[], selectedSymbols: string[]): boolean {
  return symbols.length === selectedSymbols.length;
}

function buildCandidateSources(customFormulas: string[]): {
  sources: CandidateSource[];
  skippedCustomFormulas: SkippedCustomFormula[];
} {
  const sources: CandidateSource[] = [];
  const skippedCustomFormulas: SkippedCustomFormula[] = [];
  const seenFormulaSet = new Set<string>();

  for (const compound of COMMON_COMPOUNDS) {
    try {
      const parsed = parseFormulaExpression(compound.formula);
      if (seenFormulaSet.has(parsed.expression)) {
        continue;
      }

      seenFormulaSet.add(parsed.expression);
      sources.push({
        formula: parsed.expression,
        category: compound.category,
        weight: compound.weight,
        source: "common",
        counts: parsed.counts,
      });
    } catch {
      continue;
    }
  }

  for (const rawFormula of customFormulas) {
    const formula = rawFormula.trim();
    if (!formula) {
      continue;
    }

    try {
      const parsed = parseFormulaExpression(formula);

      if (seenFormulaSet.has(parsed.expression)) {
        skippedCustomFormulas.push({
          formula,
          reason: "与现有候选重复",
        });
        continue;
      }

      seenFormulaSet.add(parsed.expression);
      sources.push({
        formula: parsed.expression,
        category: "custom",
        weight: 1,
        source: "custom",
        counts: parsed.counts,
      });
    } catch (error) {
      skippedCustomFormulas.push({
        formula,
        reason:
          error instanceof Error
            ? error.message
            : "化学式解析失败，请检查输入格式",
      });
    }
  }

  return {
    sources,
    skippedCustomFormulas,
  };
}

function toCandidateModels(
  selectedSymbols: string[],
  customFormulas: string[],
): CandidateBuildResult {
  const selectedSet = new Set(selectedSymbols);
  const acceptedCustomFormulas: string[] = [];
  const { sources, skippedCustomFormulas } = buildCandidateSources(customFormulas);

  const candidates: ParsedCandidate[] = [];
  for (const source of sources) {
    const symbols = Object.keys(source.counts);

    const unsupportedSymbols = symbols.filter((symbol) => !selectedSet.has(symbol));
    if (unsupportedSymbols.length > 0) {
      if (source.source === "custom") {
        skippedCustomFormulas.push({
          formula: source.formula,
          reason: `包含未选定元素: ${unsupportedSymbols.join(", ")}`,
        });
      }
      continue;
    }

    const atomTotal = symbols.reduce(
      (sum, symbol) => sum + (source.counts[symbol] ?? 0),
      0,
    );
    if (atomTotal <= 0) {
      if (source.source === "custom") {
        skippedCustomFormulas.push({
          formula: source.formula,
          reason: "原子计数无效",
        });
      }
      continue;
    }

    const fractions: FractionMap = {};
    for (const symbol of symbols) {
      fractions[symbol] = (source.counts[symbol] ?? 0) / atomTotal;
    }

    candidates.push({
      formula: source.formula,
      category: source.category,
      weight: source.weight,
      source: source.source,
      symbols,
      fractions,
    });

    if (source.source === "custom") {
      acceptedCustomFormulas.push(source.formula);
    }
  }

  return {
    candidates,
    acceptedCustomFormulas,
    skippedCustomFormulas,
  };
}

function scoreSingle(
  candidate: ParsedCandidate,
  selectedSymbols: string[],
  inputFractions: FractionMap,
): FormulaPrediction | null {
  const candidateSymbols = candidate.symbols;
  if (!isFullCoverage(candidateSymbols, selectedSymbols)) {
    return null;
  }

  const normalizedInput: FractionMap = {};
  for (const symbol of selectedSymbols) {
    normalizedInput[symbol] = inputFractions[symbol] ?? 0;
  }

  const candidateLocal: FractionMap = {};
  for (const symbol of selectedSymbols) {
    candidateLocal[symbol] = candidate.fractions[symbol] ?? 0;
  }

  const error = meanAbsError(selectedSymbols, normalizedInput, candidateLocal);
  const fit = Math.max(0, 1 - error * 2.2);
  const score = 100 * (0.75 * fit + 0.25 * candidate.weight);

  return {
    expression: candidate.formula,
    mode: "single",
    score: roundTo(score, 2),
    coverage: 100,
    categories: [CATEGORY_LABEL[candidate.category] ?? candidate.category],
    note: "单化学式覆盖全部选定元素",
  };
}

function blendFractions(
  left: FractionMap,
  right: FractionMap,
  alpha: number,
): FractionMap {
  const keys = new Set([...Object.keys(left), ...Object.keys(right)]);
  const out: FractionMap = {};
  for (const key of keys) {
    out[key] = alpha * (left[key] ?? 0) + (1 - alpha) * (right[key] ?? 0);
  }
  return out;
}

function scorePair(
  left: ParsedCandidate,
  right: ParsedCandidate,
  selectedSymbols: string[],
  inputFractions: FractionMap,
): FormulaPrediction | null {
  const unionSymbols = Array.from(new Set([...left.symbols, ...right.symbols]));
  if (!isFullCoverage(unionSymbols, selectedSymbols)) {
    return null;
  }

  let bestAlpha = 0.5;
  let bestFit = -1;

  for (let alpha = 0.1; alpha <= 0.9; alpha += 0.05) {
    const blended = blendFractions(left.fractions, right.fractions, alpha);
    const error = meanAbsError(selectedSymbols, inputFractions, blended);
    const fit = Math.max(0, 1 - error * 2.4);

    if (fit > bestFit) {
      bestFit = fit;
      bestAlpha = alpha;
    }
  }

  if (bestFit <= 0) {
    return null;
  }

  const score = 100 * (0.7 * bestFit + 0.3 * ((left.weight + right.weight) / 2));
  const ratioLeft = Math.max(1, Math.round(bestAlpha * 10));
  const ratioRight = Math.max(1, Math.round((1 - bestAlpha) * 10));
  const expression = `${ratioLeft}${left.formula}+${ratioRight}${right.formula}`;

  const categories = Array.from(
    new Set([
      CATEGORY_LABEL[left.category] ?? left.category,
      CATEGORY_LABEL[right.category] ?? right.category,
    ]),
  );

  return {
    expression,
    mode: "pair",
    score: roundTo(score, 2),
    coverage: 100,
    categories,
    note: "组合并集覆盖全部选定元素",
  };
}

function dedupePredictions(predictions: FormulaPrediction[]): FormulaPrediction[] {
  const bestByExpression = new Map<string, FormulaPrediction>();

  for (const prediction of predictions) {
    const existing = bestByExpression.get(prediction.expression);
    if (!existing || prediction.score > existing.score) {
      bestByExpression.set(prediction.expression, prediction);
    }
  }

  return Array.from(bestByExpression.values());
}

export function predictFormulaCandidatesDetailed(
  globalResult: GlobalCompositionResult,
  selectedSymbols: string[],
  options: PredictionOptions = {},
): PredictionBundle {
  const activeSymbols = selectedSymbols.filter((symbol) => {
    const row = globalResult.rows.find((item) => item.symbol === symbol);
    return !!row && row.mass > 0;
  });

  const diagnostics: PredictionDiagnostics = {
    activeSymbols,
    acceptedCustomFormulas: [],
    skippedCustomFormulas: [],
  };

  if (activeSymbols.length === 0 || globalResult.totalMoles <= 0) {
    return {
      predictions: [],
      diagnostics,
    };
  }

  const maxResults = Math.max(1, Math.floor(options.maxResults ?? DEFAULT_MAX_RESULTS));
  const minProbability = Math.max(
    0,
    Math.min(100, options.minProbability ?? DEFAULT_MIN_PROBABILITY),
  );

  const { candidates, acceptedCustomFormulas, skippedCustomFormulas } =
    toCandidateModels(activeSymbols, options.customFormulas ?? []);

  diagnostics.acceptedCustomFormulas = acceptedCustomFormulas;
  diagnostics.skippedCustomFormulas = skippedCustomFormulas;

  const inputFractions = buildInputAtFractions(globalResult);

  const singlePredictions = candidates
    .map((candidate) => scoreSingle(candidate, activeSymbols, inputFractions))
    .filter((item): item is FormulaPrediction => !!item);

  const pairPredictions: FormulaPrediction[] = [];
  for (let i = 0; i < candidates.length - 1; i += 1) {
    for (let j = i + 1; j < candidates.length; j += 1) {
      const pair = scorePair(
        candidates[i],
        candidates[j],
        activeSymbols,
        inputFractions,
      );
      if (pair) {
        pairPredictions.push(pair);
      }
    }
  }

  const predictions = dedupePredictions([...singlePredictions, ...pairPredictions])
    .filter((item) => item.score > minProbability)
    .sort((left, right) => right.score - left.score)
    .slice(0, maxResults);

  return {
    predictions,
    diagnostics,
  };
}

export function predictFormulaCandidates(
  globalResult: GlobalCompositionResult,
  selectedSymbols: string[],
  options: PredictionOptions = {},
): FormulaPrediction[] {
  return predictFormulaCandidatesDetailed(globalResult, selectedSymbols, options).predictions;
}

