import { ELEMENTS } from "../data/elements";
import { parseFormulaExpression, roundTo } from "./chemistry";
import type {
  GaussianSolveResult,
  IngredientFormulaAnalysis,
  IngredientMassFraction,
  InverseSolveInput,
  InverseSolveResult,
} from "../types/inverseFormulation";

const EPS = 1e-10;
const DEFAULT_WT_TOLERANCE = 0.1;
const MIN_INGREDIENT_COUNT = 2;
const MAX_INGREDIENT_COUNT = 5;
const REGULARIZATION_FACTOR = 1e-10;

function normalizeSelectedSymbols(symbols: string[]): string[] {
  return Array.from(new Set(symbols)).filter((symbol) => !!ELEMENTS[symbol]);
}

function normalizeTargetMap(
  selectedSymbols: string[],
  targetWtPercentBySymbol: Record<string, number>,
): Record<string, number> {
  const target: Record<string, number> = {};
  for (const symbol of selectedSymbols) {
    target[symbol] = targetWtPercentBySymbol[symbol] ?? 0;
  }
  return target;
}

function sumValues(map: Record<string, number>): number {
  return Object.values(map).reduce((sum, value) => sum + value, 0);
}

function buildMassFractions(
  formulaExpression: string,
  selectedSymbols: string[],
): IngredientFormulaAnalysis {
  const composition = parseFormulaExpression(formulaExpression);
  const allSymbols = Object.keys(composition.counts);
  const selectedSet = new Set(selectedSymbols);
  const unsupportedSymbols = allSymbols.filter((symbol) => !selectedSet.has(symbol));

  const massFractionsBySymbol: Record<string, number> = {};
  for (const symbol of selectedSymbols) {
    const count = composition.counts[symbol] ?? 0;
    const mass = count * ELEMENTS[symbol].atomicWeight;
    massFractionsBySymbol[symbol] = composition.molarMass > 0 ? mass / composition.molarMass : 0;
  }

  return {
    normalizedExpression: composition.expression,
    massFractionsBySymbol,
    unsupportedSymbols,
    allSymbols,
  };
}

export function analyzeIngredientFormula(
  formulaExpression: string,
  selectedSymbols: string[],
): IngredientFormulaAnalysis {
  const normalizedSymbols = normalizeSelectedSymbols(selectedSymbols);
  if (normalizedSymbols.length === 0) {
    throw new Error("目标元素为空，无法解析原料。");
  }

  return buildMassFractions(formulaExpression, normalizedSymbols);
}

export function gaussianEliminationSolve(
  matrix: number[][],
  vector: number[],
): GaussianSolveResult {
  const n = matrix.length;

  if (n === 0 || matrix.some((row) => row.length !== n) || vector.length !== n) {
    return { ok: false, reason: "singular-matrix" };
  }

  const a = matrix.map((row) => [...row]);
  const b = [...vector];

  for (let col = 0; col < n; col += 1) {
    let pivotRow = col;
    let pivotAbs = Math.abs(a[col][col]);

    for (let row = col + 1; row < n; row += 1) {
      const current = Math.abs(a[row][col]);
      if (current > pivotAbs) {
        pivotAbs = current;
        pivotRow = row;
      }
    }

    if (pivotAbs <= EPS) {
      return { ok: false, reason: "singular-matrix" };
    }

    if (pivotRow !== col) {
      [a[col], a[pivotRow]] = [a[pivotRow], a[col]];
      [b[col], b[pivotRow]] = [b[pivotRow], b[col]];
    }

    for (let row = col + 1; row < n; row += 1) {
      const factor = a[row][col] / a[col][col];
      if (Math.abs(factor) <= EPS) {
        continue;
      }

      for (let k = col; k < n; k += 1) {
        a[row][k] -= factor * a[col][k];
      }
      b[row] -= factor * b[col];
    }
  }

  const x = new Array<number>(n).fill(0);
  for (let row = n - 1; row >= 0; row -= 1) {
    let rhs = b[row];
    for (let col = row + 1; col < n; col += 1) {
      rhs -= a[row][col] * x[col];
    }

    const pivot = a[row][row];
    if (Math.abs(pivot) <= EPS) {
      return { ok: false, reason: "singular-matrix" };
    }

    x[row] = rhs / pivot;
  }

  return { ok: true, solution: x };
}

function solveByRegularizedLeastSquares(
  matrix: number[][],
  vector: number[],
): GaussianSolveResult {
  const rowCount = matrix.length;
  const columnCount = rowCount > 0 ? matrix[0].length : 0;

  if (
    rowCount === 0 ||
    columnCount === 0 ||
    matrix.some((row) => row.length !== columnCount) ||
    vector.length !== rowCount
  ) {
    return { ok: false, reason: "singular-matrix" };
  }

  const normalMatrix: number[][] = Array.from({ length: columnCount }, () =>
    new Array<number>(columnCount).fill(0),
  );
  const normalVector = new Array<number>(columnCount).fill(0);

  for (let row = 0; row < rowCount; row += 1) {
    const aRow = matrix[row];
    const bValue = vector[row];

    for (let i = 0; i < columnCount; i += 1) {
      normalVector[i] += aRow[i] * bValue;
      for (let j = 0; j < columnCount; j += 1) {
        normalMatrix[i][j] += aRow[i] * aRow[j];
      }
    }
  }

  let maxDiagonal = 0;
  for (let i = 0; i < columnCount; i += 1) {
    const diagonalAbs = Math.abs(normalMatrix[i][i]);
    if (diagonalAbs > maxDiagonal) {
      maxDiagonal = diagonalAbs;
    }
  }

  const lambda = REGULARIZATION_FACTOR * Math.max(maxDiagonal, 1);
  for (let i = 0; i < columnCount; i += 1) {
    normalMatrix[i][i] += lambda;
  }

  return gaussianEliminationSolve(normalMatrix, normalVector);
}

function buildIngredientMassesMap(
  ingredients: IngredientMassFraction[],
  massesByIndex: number[],
): Record<string, number> {
  const result: Record<string, number> = {};
  ingredients.forEach((ingredient, index) => {
    result[ingredient.id] = massesByIndex[index];
  });
  return result;
}

function buildAchievedMassBySymbol(
  selectedSymbols: string[],
  ingredients: IngredientMassFraction[],
  massesByIndex: number[],
): Record<string, number> {
  const achieved: Record<string, number> = {};
  for (const symbol of selectedSymbols) {
    achieved[symbol] = 0;
  }

  ingredients.forEach((ingredient, index) => {
    const ingredientMass = massesByIndex[index] ?? 0;
    for (const symbol of selectedSymbols) {
      achieved[symbol] +=
        (ingredient.massFractionsBySymbol[symbol] ?? 0) * ingredientMass;
    }
  });

  return achieved;
}

function buildAchievedWtBySymbol(
  selectedSymbols: string[],
  achievedMassBySymbol: Record<string, number>,
): Record<string, number> {
  const totalMass = selectedSymbols.reduce(
    (sum, symbol) => sum + (achievedMassBySymbol[symbol] ?? 0),
    0,
  );

  const achievedWt: Record<string, number> = {};
  for (const symbol of selectedSymbols) {
    achievedWt[symbol] =
      totalMass > EPS ? (100 * (achievedMassBySymbol[symbol] ?? 0)) / totalMass : 0;
  }
  return achievedWt;
}

function maxAbsDelta(
  selectedSymbols: string[],
  left: Record<string, number>,
  right: Record<string, number>,
): number {
  let maxDelta = 0;
  for (const symbol of selectedSymbols) {
    const delta = Math.abs((left[symbol] ?? 0) - (right[symbol] ?? 0));
    if (delta > maxDelta) {
      maxDelta = delta;
    }
  }
  return maxDelta;
}

function detectMissingCoverage(
  selectedSymbols: string[],
  targetWtBySymbol: Record<string, number>,
  ingredients: IngredientMassFraction[],
): string[] {
  const missing: string[] = [];

  for (const symbol of selectedSymbols) {
    const target = targetWtBySymbol[symbol] ?? 0;
    if (target <= EPS) {
      continue;
    }

    const covered = ingredients.some(
      (ingredient) => (ingredient.massFractionsBySymbol[symbol] ?? 0) > EPS,
    );

    if (!covered) {
      missing.push(symbol);
    }
  }

  return missing;
}

interface AnchorReferenceSymbol {
  symbol: string;
  anchorMassFraction: number;
}

function resolveAnchorReferenceSymbol(
  selectedSymbols: string[],
  targetWtBySymbol: Record<string, number>,
  ingredients: IngredientMassFraction[],
  anchorIndex: number,
): AnchorReferenceSymbol | null {
  const anchorIngredient = ingredients[anchorIndex];
  let best: AnchorReferenceSymbol | null = null;

  for (const candidateSymbol of selectedSymbols) {
    const targetWt = targetWtBySymbol[candidateSymbol] ?? 0;
    if (targetWt <= EPS) {
      continue;
    }

    const candidateMassFraction =
      anchorIngredient.massFractionsBySymbol[candidateSymbol] ?? 0;
    if (candidateMassFraction <= EPS) {
      continue;
    }

    const hasOtherIngredientContribution = ingredients.some((ingredient, index) => {
      if (index === anchorIndex) {
        return false;
      }

      return (
        (ingredient.massFractionsBySymbol[candidateSymbol] ?? 0) > EPS
      );
    });

    if (hasOtherIngredientContribution) {
      continue;
    }

    if (!best || candidateMassFraction > best.anchorMassFraction) {
      best = {
        symbol: candidateSymbol,
        anchorMassFraction: candidateMassFraction,
      };
    }
  }

  return best;
}

function computeMaxResidual(matrix: number[][], vector: number[], solution: number[]): number {
  let maxResidual = 0;

  for (let row = 0; row < matrix.length; row += 1) {
    const lhs = matrix[row].reduce(
      (sum, coefficient, column) => sum + coefficient * (solution[column] ?? 0),
      0,
    );
    const residual = Math.abs(lhs - (vector[row] ?? 0));
    if (residual > maxResidual) {
      maxResidual = residual;
    }
  }

  return maxResidual;
}

export function solveInverseFormulation(input: InverseSolveInput): InverseSolveResult {
  const selectedSymbols = normalizeSelectedSymbols(input.selectedSymbols);
  const wtTolerance = input.wtTolerance ?? DEFAULT_WT_TOLERANCE;

  if (selectedSymbols.length < 2) {
    return {
      status: "invalid-input",
      message: "逆向配料至少需要 2 个目标元素。",
    };
  }

  const targetWtBySymbol = normalizeTargetMap(
    selectedSymbols,
    input.targetWtPercentBySymbol,
  );

  for (const symbol of selectedSymbols) {
    const value = targetWtBySymbol[symbol];
    if (!Number.isFinite(value) || value < 0) {
      return {
        status: "invalid-input",
        message: `目标 wt% 输入非法: ${symbol}`,
      };
    }
  }

  const targetSum = sumValues(targetWtBySymbol);
  if (Math.abs(targetSum - 100) > wtTolerance) {
    return {
      status: "invalid-input",
      message: `目标 wt% 总和为 ${roundTo(targetSum, 4)}，未达到 100。`,
    };
  }

  if (!Number.isFinite(input.anchorMass) || input.anchorMass <= 0) {
    return {
      status: "invalid-input",
      message: "基准锚点质量必须大于 0 g。",
    };
  }

  const ingredients = input.ingredients;
  if (ingredients.length < MIN_INGREDIENT_COUNT) {
    return {
      status: "invalid-input",
      message: `请至少添加 ${MIN_INGREDIENT_COUNT} 种原料。`,
    };
  }

  if (ingredients.length > MAX_INGREDIENT_COUNT) {
    return {
      status: "invalid-input",
      message: `原料数量最多支持 ${MAX_INGREDIENT_COUNT} 种，当前为 ${ingredients.length}。`,
    };
  }

  const anchorIndex = ingredients.findIndex(
    (ingredient) => ingredient.id === input.anchorIngredientId,
  );

  if (anchorIndex < 0) {
    return {
      status: "invalid-input",
      message: "请选择有效的基准锚点原料。",
    };
  }

  const missingSymbols = detectMissingCoverage(
    selectedSymbols,
    targetWtBySymbol,
    ingredients,
  );

  if (missingSymbols.length > 0) {
    return {
      status: "no-solution",
      message: `此原料组合无法覆盖目标元素: ${missingSymbols.join(", ")}。`,
    };
  }

  const anchorIngredient = ingredients[anchorIndex];
  const anchorReferenceSymbol = resolveAnchorReferenceSymbol(
    selectedSymbols,
    targetWtBySymbol,
    ingredients,
    anchorIndex,
  );

  if (!anchorReferenceSymbol) {
    return {
      status: "invalid-input",
      message:
        "无法根据锚点原料反推总质量：锚点需独占至少一个目标元素（且该元素目标 wt% > 0）。",
    };
  }

  const anchorTargetWt = targetWtBySymbol[anchorReferenceSymbol.symbol] ?? 0;
  if (anchorTargetWt <= EPS) {
    return {
      status: "invalid-input",
      message: `锚点参考元素 ${anchorReferenceSymbol.symbol} 的目标 wt% 必须大于 0。`,
    };
  }

  const totalMass =
    (input.anchorMass * anchorReferenceSymbol.anchorMassFraction) /
    (anchorTargetWt / 100);
  if (!Number.isFinite(totalMass) || totalMass <= 0) {
    return {
      status: "invalid-input",
      message: "无法根据锚点质量反推样品总质量，请检查锚点质量和目标 wt%。",
    };
  }

  const unknownIngredientIndices = ingredients
    .map((_, index) => index)
    .filter((index) => index !== anchorIndex);

  if (unknownIngredientIndices.length === 0) {
    return {
      status: "invalid-input",
      message: "至少需要一个非锚点原料，才能反求其余化合物质量。",
    };
  }

  const targetMassBySymbol: Record<string, number> = {};
  for (const symbol of selectedSymbols) {
    targetMassBySymbol[symbol] = (totalMass * (targetWtBySymbol[symbol] ?? 0)) / 100;
  }

  const matrix: number[][] = [];
  const vector: number[] = [];
  const equationSymbols: string[] = [];

  for (const symbol of selectedSymbols) {
    const row: number[] = [];

    for (const ingredientIndex of unknownIngredientIndices) {
      const ingredient = ingredients[ingredientIndex];
      row.push(ingredient.massFractionsBySymbol[symbol] ?? 0);
    }

    const anchorContribution =
      (anchorIngredient.massFractionsBySymbol[symbol] ?? 0) * input.anchorMass;
    const rhs = (targetMassBySymbol[symbol] ?? 0) - anchorContribution;

    const rowHasSignal = row.some((coefficient) => Math.abs(coefficient) > EPS);

    if (!rowHasSignal) {
      if (Math.abs(rhs) > EPS) {
        return {
          status: "no-solution",
          message: `目标元素 ${symbol} 无法由非锚点原料满足质量守恒。`,
        };
      }

      continue;
    }

    equationSymbols.push(symbol);
    matrix.push(row);
    vector.push(rhs);
  }

  if (matrix.length === 0) {
    return {
      status: "invalid-input",
      message: "有效方程数量为 0，无法执行逆向配料求解。",
    };
  }

  let solveResult: GaussianSolveResult;
  if (matrix.length === unknownIngredientIndices.length) {
    solveResult = gaussianEliminationSolve(matrix, vector);
  } else {
    solveResult = solveByRegularizedLeastSquares(matrix, vector);
  }

  if (!solveResult.ok || !solveResult.solution) {
    return {
      status: "singular-matrix",
      message: "线性方程组奇异或退化，当前原料组合无法稳定求解。",
      diagnostics: ["建议调整原料组合，避免强线性相关。"],
    };
  }

  const massesByIndex = new Array<number>(ingredients.length).fill(0);
  massesByIndex[anchorIndex] = input.anchorMass;

  solveResult.solution.forEach((value, idx) => {
    const ingredientIndex = unknownIngredientIndices[idx];
    massesByIndex[ingredientIndex] = value;
  });

  const maxResidual = computeMaxResidual(matrix, vector, solveResult.solution);
  const residualTolerance = Math.max(1e-6, totalMass * 1e-6);

  if (maxResidual > residualTolerance) {
    return {
      status: "no-solution",
      message: "当前原料组合无法同时满足目标元素质量守恒（残差过大）。",
      diagnostics: [
        `方程数: ${equationSymbols.length}`,
        `未知数: ${unknownIngredientIndices.length}`,
        `最大残差: ${roundTo(maxResidual, 8)} g`,
      ],
    };
  }

  const negativeMassRows = massesByIndex
    .map((mass, index) => ({ mass, index }))
    .filter((row) => row.mass < -EPS);

  if (negativeMassRows.length > 0) {
    return {
      status: "negative-solution",
      message: "此原料组合无法配比出目标体系（求解结果出现负称量质量）。",
      diagnostics: negativeMassRows.map(
        (row) => `${ingredients[row.index].formula}: ${roundTo(row.mass, 6)} g`,
      ),
    };
  }

  for (let i = 0; i < massesByIndex.length; i += 1) {
    if (Math.abs(massesByIndex[i]) <= EPS) {
      massesByIndex[i] = 0;
    }
  }

  const achievedMassBySymbol = buildAchievedMassBySymbol(
    selectedSymbols,
    ingredients,
    massesByIndex,
  );

  const achievedWtBySymbol = buildAchievedWtBySymbol(
    selectedSymbols,
    achievedMassBySymbol,
  );

  const maxDelta = maxAbsDelta(selectedSymbols, achievedWtBySymbol, targetWtBySymbol);

  if (maxDelta > wtTolerance) {
    return {
      status: "no-solution",
      message: "当前原料组合无法在容差内满足目标 wt%。",
      diagnostics: [`最大 wt% 偏差: ${roundTo(maxDelta, 6)}%`],
    };
  }

  return {
    status: "success",
    message: `逆向配料求解成功。反推样品总质量约 ${roundTo(totalMass, 6)} g。`,
    ingredientMasses: buildIngredientMassesMap(ingredients, massesByIndex),
    achievedWtPercentBySymbol: achievedWtBySymbol,
    targetWtPercentBySymbol: targetWtBySymbol,
    maxAbsDelta: roundTo(maxDelta, 6),
  };
}

