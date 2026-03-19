export type InverseSolveStatus =
  | "success"
  | "invalid-input"
  | "singular-matrix"
  | "no-solution"
  | "negative-solution";

export interface IngredientMassFraction {
  id: string;
  formula: string;
  massFractionsBySymbol: Record<string, number>;
}

export interface IngredientFormulaAnalysis {
  normalizedExpression: string;
  massFractionsBySymbol: Record<string, number>;
  unsupportedSymbols: string[];
  allSymbols: string[];
}

export interface GaussianSolveResult {
  ok: boolean;
  solution?: number[];
  reason?: "singular-matrix";
}

export interface InverseSolveInput {
  selectedSymbols: string[];
  targetWtPercentBySymbol: Record<string, number>;
  ingredients: IngredientMassFraction[];
  anchorIngredientId: string;
  anchorMass: number;
  wtTolerance?: number;
}

export interface InverseSolveSuccess {
  status: "success";
  message: string;
  ingredientMasses: Record<string, number>;
  achievedWtPercentBySymbol: Record<string, number>;
  targetWtPercentBySymbol: Record<string, number>;
  maxAbsDelta: number;
}

export interface InverseSolveFailure {
  status: Exclude<InverseSolveStatus, "success">;
  message: string;
  diagnostics?: string[];
}

export type InverseSolveResult = InverseSolveSuccess | InverseSolveFailure;

