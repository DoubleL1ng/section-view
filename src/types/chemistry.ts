export interface ElementInfo {
  atomicNumber: number;
  symbol: string;
  name: string;
  atomicWeight: number;
}

export type ElementDictionary = Record<string, ElementInfo>;

export interface FormulaComposition {
  formula: string;
  counts: Record<string, number>;
  molarMass: number;
}

export interface FormulaExpressionTerm {
  source: string;
  coefficient: number;
  composition: FormulaComposition;
}

export interface FormulaExpressionComposition {
  expression: string;
  terms: FormulaExpressionTerm[];
  counts: Record<string, number>;
  molarMass: number;
}

export interface FormulaBreakdownRow {
  symbol: string;
  count: number;
  atomicWeight: number;
  moles: number;
  mass: number;
}

export interface FormulaBreakdown {
  composition: FormulaExpressionComposition;
  compoundMass: number;
  compoundMoles: number;
  rows: FormulaBreakdownRow[];
}

export type CompositionInputMode = "mass" | "wt" | "at";

export type TernaryNormalizationMode = "at" | "wt";

export type PredictionMode = "single" | "pair";

export interface FormulaPrediction {
  expression: string;
  mode: PredictionMode;
  score: number;
  coverage: number;
  categories: string[];
  note: string;
}

export interface ReverseIngredientDraftSnapshot {
  id: string;
  formula: string;
}

export interface ReverseBatchSnapshotState {
  activeSymbols: string[];
  massBySymbol: Record<string, number>;
  attachedEnabled: boolean;
  attachedSymbols: string[];
  inputMode: CompositionInputMode;
  totalMassInput?: string;
  modeValueBySymbol: Record<string, string>;
  ingredientDrafts: ReverseIngredientDraftSnapshot[];
  anchorIngredientId: string;
  anchorMassInput: string;
}

export interface SectionViewAppSnapshotState {
  selectedSymbols: string[];
  massBySymbol: Record<string, number>;
  customFormulaPool: string[];
  ternaryNormalizationMode: TernaryNormalizationMode;
}

export interface SectionViewSnapshot {
  id: string;
  name: string;
  version: number;
  createdAt: string;
  appState: SectionViewAppSnapshotState;
  reverseState: ReverseBatchSnapshotState;
}

export interface CompositionRow {
  symbol: string;
  name: string;
  atomicWeight: number;
  mass: number;
  moles: number;
  wtPercent: number;
  atPercent: number;
}

export interface GlobalCompositionResult {
  rows: CompositionRow[];
  totalMass: number;
  totalMoles: number;
}

export type TernaryTuple = [string, string, string];

export interface TernaryPoint {
  key: string;
  elements: TernaryTuple;
  localMoles: [number, number, number];
  localAtPercent: [number, number, number];
  localTotalMoles: number;
}



