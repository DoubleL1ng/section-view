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

export interface FormulaBreakdownRow {
  symbol: string;
  count: number;
  atomicWeight: number;
  moles: number;
  mass: number;
}

export interface FormulaBreakdown {
  composition: FormulaComposition;
  compoundMass: number;
  compoundMoles: number;
  rows: FormulaBreakdownRow[];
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

