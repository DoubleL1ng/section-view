import { ELEMENTS } from "../data/elements";
import type {
  FormulaBreakdown,
  FormulaComposition,
  FormulaExpressionComposition,
  FormulaExpressionTerm,
  GlobalCompositionResult,
  TernaryPoint,
  TernaryTuple,
} from "../types/chemistry";

export const DISPLAY_PRECISION = 4;
export const MAX_TERNARY_COMBINATIONS = 120;

const FORMULA_TOKEN_REGEX = /([A-Z][a-z]?)(\d*)/g;

export function roundTo(value: number, digits = DISPLAY_PRECISION): number {
  if (!Number.isFinite(value)) {
    return 0;
  }

  const factor = 10 ** digits;
  return Math.round((value + Number.EPSILON) * factor) / factor;
}

export function formatNumber(value: number, digits = DISPLAY_PRECISION): string {
  return roundTo(value, digits).toFixed(digits);
}

export function clampMass(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return value;
}

export function combinationCount(n: number): number {
  if (n < 3) {
    return 0;
  }
  return (n * (n - 1) * (n - 2)) / 6;
}

export function parseFormula(formulaInput: string): FormulaComposition {
  const formula = formulaInput.trim();
  if (!formula) {
    throw new Error("化学式不能为空。");
  }

  FORMULA_TOKEN_REGEX.lastIndex = 0;

  let cursor = 0;
  const counts: Record<string, number> = {};

  for (const match of formula.matchAll(FORMULA_TOKEN_REGEX)) {
    const [token, symbol, countText] = match;
    const matchIndex = match.index ?? 0;

    if (matchIndex !== cursor) {
      throw new Error(`无法解析化学式: ${formula}`);
    }

    if (!ELEMENTS[symbol]) {
      throw new Error(`未知元素符号: ${symbol}`);
    }

    const count = countText ? Number.parseInt(countText, 10) : 1;
    if (!Number.isInteger(count) || count <= 0) {
      throw new Error(`元素下标非法: ${token}`);
    }

    counts[symbol] = (counts[symbol] ?? 0) + count;
    cursor += token.length;
  }

  if (cursor !== formula.length) {
    throw new Error(`化学式语法不支持或包含非法字符: ${formula}`);
  }

  let molarMass = 0;
  for (const [symbol, count] of Object.entries(counts)) {
    molarMass += ELEMENTS[symbol].atomicWeight * count;
  }

  if (molarMass <= 0) {
    throw new Error("化学式摩尔质量计算失败。");
  }

  return {
    formula,
    counts,
    molarMass,
  };
}

function parseExpressionTerm(rawTerm: string): FormulaExpressionTerm {
  const source = rawTerm.trim();
  if (!source) {
    throw new Error("化学式表达式包含空项，请检查 '+' 两侧内容。");
  }

  let coefficient = 1;
  let formulaText = source;

  const coefficientMatch = source.match(/^(\d+)([A-Z].*)$/);
  if (coefficientMatch) {
    coefficient = Number.parseInt(coefficientMatch[1], 10);
    formulaText = coefficientMatch[2];
  }

  if (!Number.isInteger(coefficient) || coefficient <= 0) {
    throw new Error(`化学式系数非法: ${source}`);
  }

  const composition = parseFormula(formulaText);
  return {
    source,
    coefficient,
    composition,
  };
}

export function parseFormulaExpression(
  expressionInput: string,
): FormulaExpressionComposition {
  const normalized = expressionInput.replace(/\s+/g, "").trim();
  if (!normalized) {
    throw new Error("化学式不能为空。");
  }

  const rawTerms = normalized.split("+");
  if (rawTerms.some((term) => term.trim().length === 0)) {
    throw new Error("化学式表达式格式错误，请检查 '+' 连接。\n示例: Fe2O3+FeO");
  }

  const terms = rawTerms.map((term) => parseExpressionTerm(term));
  const counts: Record<string, number> = {};
  let molarMass = 0;

  for (const term of terms) {
    molarMass += term.coefficient * term.composition.molarMass;
    for (const [symbol, count] of Object.entries(term.composition.counts)) {
      counts[symbol] = (counts[symbol] ?? 0) + term.coefficient * count;
    }
  }

  if (molarMass <= 0) {
    throw new Error("化学式表达式摩尔质量计算失败。");
  }

  return {
    expression: normalized,
    terms,
    counts,
    molarMass,
  };
}

export function splitCompoundMass(
  formulaInput: string,
  compoundMass: number,
): FormulaBreakdown {
  const composition = parseFormulaExpression(formulaInput);
  const safeMass = clampMass(compoundMass);

  if (safeMass <= 0) {
    throw new Error("化合物总质量必须大于 0 g。");
  }

  const compoundMoles = safeMass / composition.molarMass;

  const rows = Object.entries(composition.counts)
    .map(([symbol, count]) => {
      const atomicWeight = ELEMENTS[symbol].atomicWeight;
      const moles = compoundMoles * count;
      const mass = moles * atomicWeight;

      return {
        symbol,
        count,
        atomicWeight,
        moles,
        mass,
      };
    })
    .sort((a, b) => ELEMENTS[a.symbol].atomicNumber - ELEMENTS[b.symbol].atomicNumber);

  return {
    composition,
    compoundMass: safeMass,
    compoundMoles,
    rows,
  };
}

function getValidatedSymbols(selectedSymbols: string[]): string[] {
  const deduped = Array.from(new Set(selectedSymbols)).filter(
    (symbol) => !!ELEMENTS[symbol],
  );

  if (deduped.length === 0) {
    throw new Error("请先选择至少一个有效元素。\n");
  }

  return deduped;
}

function assertTotalMass(totalMass: number): number {
  const safe = clampMass(totalMass);
  if (safe <= 0) {
    throw new Error("总质量必须大于 0 g。\n");
  }
  return safe;
}

export function massMapFromWeightPercent(
  selectedSymbols: string[],
  wtPercentBySymbol: Record<string, number>,
  totalMass: number,
): Record<string, number> {
  const symbols = getValidatedSymbols(selectedSymbols);
  const safeTotalMass = assertTotalMass(totalMass);

  const values = symbols.map((symbol) => {
    const raw = wtPercentBySymbol[symbol];
    if (!Number.isFinite(raw) || raw < 0) {
      throw new Error(`元素 ${symbol} 的 wt% 输入非法。`);
    }
    return raw;
  });

  const sum = values.reduce((acc, value) => acc + value, 0);
  if (sum <= 0) {
    throw new Error("wt% 总和必须大于 0。\n");
  }

  const result: Record<string, number> = {};
  symbols.forEach((symbol, index) => {
    result[symbol] = safeTotalMass * (values[index] / sum);
  });
  return result;
}

export function massMapFromAtomicPercent(
  selectedSymbols: string[],
  atPercentBySymbol: Record<string, number>,
  totalMass: number,
): Record<string, number> {
  const symbols = getValidatedSymbols(selectedSymbols);
  const safeTotalMass = assertTotalMass(totalMass);

  const atValues = symbols.map((symbol) => {
    const raw = atPercentBySymbol[symbol];
    if (!Number.isFinite(raw) || raw < 0) {
      throw new Error(`元素 ${symbol} 的 at% 输入非法。`);
    }
    return raw;
  });

  const atSum = atValues.reduce((acc, value) => acc + value, 0);
  if (atSum <= 0) {
    throw new Error("at% 总和必须大于 0。\n");
  }

  const normalizedFractions = atValues.map((value) => value / atSum);
  const weightedAtomicMass = normalizedFractions.reduce(
    (acc, fraction, index) =>
      acc + fraction * ELEMENTS[symbols[index]].atomicWeight,
    0,
  );

  if (weightedAtomicMass <= 0) {
    throw new Error("at% 输入无法换算为有效质量。\n");
  }

  const result: Record<string, number> = {};
  symbols.forEach((symbol, index) => {
    const atomicWeight = ELEMENTS[symbol].atomicWeight;
    result[symbol] =
      safeTotalMass * ((normalizedFractions[index] * atomicWeight) / weightedAtomicMass);
  });

  return result;
}

export function mergeMassMaps(
  baseMassMap: Record<string, number>,
  incomingMassMap: Record<string, number>,
): Record<string, number> {
  const next: Record<string, number> = { ...baseMassMap };
  for (const [symbol, value] of Object.entries(incomingMassMap)) {
    const previous = clampMass(next[symbol] ?? 0);
    next[symbol] = previous + clampMass(value);
  }
  return next;
}

export function buildMassMapFromBreakdown(
  breakdown: FormulaBreakdown,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const row of breakdown.rows) {
    map[row.symbol] = row.mass;
  }
  return map;
}

export function calculateGlobalComposition(
  selectedSymbols: string[],
  massBySymbol: Record<string, number>,
): GlobalCompositionResult {
  const dedupedSymbols = Array.from(new Set(selectedSymbols)).filter(
    (symbol) => !!ELEMENTS[symbol],
  );

  const baseRows = dedupedSymbols.map((symbol) => {
    const mass = clampMass(massBySymbol[symbol] ?? 0);
    const atomicWeight = ELEMENTS[symbol].atomicWeight;
    const moles = mass / atomicWeight;

    return {
      symbol,
      name: ELEMENTS[symbol].name,
      atomicWeight,
      mass,
      moles,
    };
  });

  const totalMass = baseRows.reduce((sum, row) => sum + row.mass, 0);
  const totalMoles = baseRows.reduce((sum, row) => sum + row.moles, 0);

  const rows = baseRows.map((row) => ({
    ...row,
    wtPercent: totalMass > 0 ? (row.mass / totalMass) * 100 : 0,
    atPercent: totalMoles > 0 ? (row.moles / totalMoles) * 100 : 0,
  }));

  return {
    rows,
    totalMass,
    totalMoles,
  };
}

export function generateTernaryCombinations(symbols: string[]): TernaryTuple[] {
  const unique = Array.from(new Set(symbols));
  const result: TernaryTuple[] = [];

  for (let i = 0; i < unique.length - 2; i += 1) {
    for (let j = i + 1; j < unique.length - 1; j += 1) {
      for (let k = j + 1; k < unique.length; k += 1) {
        result.push([unique[i], unique[j], unique[k]]);
      }
    }
  }

  return result;
}

function normalizeTripletTo100(values: [number, number, number]): [number, number, number] {
  const sum = values[0] + values[1] + values[2];
  if (sum <= 0) {
    return [0, 0, 0];
  }

  const normalized: [number, number, number] = [
    (values[0] / sum) * 100,
    (values[1] / sum) * 100,
    (values[2] / sum) * 100,
  ];

  const normalizedSum = normalized[0] + normalized[1] + normalized[2];
  const diff = 100 - normalizedSum;

  let maxIndex = 0;
  if (normalized[1] > normalized[maxIndex]) {
    maxIndex = 1;
  }
  if (normalized[2] > normalized[maxIndex]) {
    maxIndex = 2;
  }

  normalized[maxIndex] += diff;
  return normalized;
}

export function buildTernaryPoints(
  combinations: TernaryTuple[],
  globalResult: GlobalCompositionResult,
): TernaryPoint[] {
  const molesBySymbol = new Map(
    globalResult.rows.map((row) => [row.symbol, row.moles]),
  );

  return combinations.map((combo) => {
    const localMoles: [number, number, number] = [
      molesBySymbol.get(combo[0]) ?? 0,
      molesBySymbol.get(combo[1]) ?? 0,
      molesBySymbol.get(combo[2]) ?? 0,
    ];

    const localAtPercent = normalizeTripletTo100(localMoles);
    const localTotalMoles = localMoles[0] + localMoles[1] + localMoles[2];

    return {
      key: combo.join("-"),
      elements: combo,
      localMoles,
      localAtPercent,
      localTotalMoles,
    };
  });
}


