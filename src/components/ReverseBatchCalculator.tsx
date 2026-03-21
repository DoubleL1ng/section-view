import { useEffect, useMemo, useRef, useState } from "react";
import { ELEMENT_LIST, ELEMENTS } from "../data/elements";
import {
  calculateGlobalComposition,
  formatNumber,
  massMapFromAtomicPercent,
  massMapFromWeightPercent,
} from "../lib/chemistry";
import {
  analyzeIngredientFormula,
  solveInverseFormulation,
} from "../lib/inverseFormulation";
import type {
  CompositionInputMode,
  ReverseBatchSnapshotState,
} from "../types/chemistry";
import type {
  IngredientMassFraction,
  InverseSolveResult,
} from "../types/inverseFormulation";

interface ReverseBatchCalculatorProps {
  initialSymbols?: string[];
  initialMassBySymbol?: Record<string, number>;
  onCompositionChange?: (payload: CompositionPayload) => void;
  onSolvedCompositionChange?: (payload: CompositionPayload) => void;
  onReverseStateChange?: (payload: ReverseBatchSnapshotState) => void;
  restoreReverseState?: ReverseBatchSnapshotState | null;
  restoreToken?: number;
}

interface CompositionPayload {
  selectedSymbols: string[];
  massBySymbol: Record<string, number>;
  analysisSymbols: string[];
  attachedSymbols: string[];
  attachedEnabled: boolean;
}

interface IngredientDraft {
  id: string;
  formula: string;
}

interface IngredientDraftAnalysis {
  id: string;
  formula: string;
  valid: boolean;
  error?: string;
  unsupportedSymbols?: string[];
  massFractionsBySymbol?: Record<string, number>;
}

const WT_SUM_TOLERANCE = 0.1;
const MIN_INGREDIENT_COUNT = 2;
const MAX_INGREDIENT_COUNT = 5;
const DEFAULT_INTERNAL_TOTAL_MASS = 100;
const DEFAULT_SYMBOLS = ["Fe", "O", "Si"];
const DEFAULT_MASS_MAP: Record<string, number> = {
  Fe: 58,
  O: 30,
  Si: 12,
};

const INPUT_MODE_LABEL: Record<CompositionInputMode, string> = {
  mass: "质量输入 (g)",
  wt: "质量百分比输入 (wt%)",
  at: "原子百分比输入 (at%)",
};

function makeDraft(formula = ""): IngredientDraft {
  return {
    id: `ingredient-${Math.random().toString(36).slice(2, 10)}`,
    formula,
  };
}

function parseMaybeNumber(value: string): number | null {
  const parsed = Number.parseFloat(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function fillSingleBlankWtValue(
  symbols: string[],
  rawValues: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = {
    ...rawValues,
  };

  const emptySymbols = symbols.filter(
    (symbol) => (next[symbol] ?? "").trim() === "",
  );
  if (emptySymbols.length !== 1) {
    return next;
  }

  const missingSymbol = emptySymbols[0];
  const used = symbols.reduce((sum, symbol) => {
    if (symbol === missingSymbol) {
      return sum;
    }

    const parsed = parseMaybeNumber(next[symbol] ?? "");
    if (parsed === null || parsed < 0) {
      return sum;
    }

    return sum + parsed;
  }, 0);

  const remainder = 100 - used;
  if (!Number.isFinite(remainder) || remainder < -1e-8) {
    return next;
  }

  next[missingSymbol] = Math.max(0, remainder).toFixed(4);
  return next;
}

function sortSymbolsByAtomicNumber(symbols: string[]): string[] {
  return [...symbols].sort(
    (left, right) => ELEMENTS[left].atomicNumber - ELEMENTS[right].atomicNumber,
  );
}

function sanitizeSymbolList(symbols: string[]): string[] {
  return sortSymbolsByAtomicNumber(
    Array.from(new Set(symbols)).filter((symbol) => !!ELEMENTS[symbol]),
  );
}

function normalizeInitialSymbols(symbols?: string[]): string[] {
  const source = symbols && symbols.length > 0 ? symbols : DEFAULT_SYMBOLS;
  return sanitizeSymbolList(source);
}

function sanitizeMassMap(
  symbols: string[],
  sourceMassBySymbol: Record<string, number> | undefined,
): Record<string, number> {
  const base = sourceMassBySymbol ?? DEFAULT_MASS_MAP;
  const map: Record<string, number> = {};
  for (const symbol of symbols) {
    const value = base[symbol];
    map[symbol] = Number.isFinite(value) && value > 0 ? value : 0;
  }
  return map;
}

function buildMassInputDraft(
  symbols: string[],
  sourceMassBySymbol: Record<string, number>,
): Record<string, string> {
  const draft: Record<string, string> = {};
  for (const symbol of symbols) {
    const value = sourceMassBySymbol[symbol] ?? 0;
    draft[symbol] = value > 0 ? formatNumber(value, 6) : "";
  }

  return draft;
}

function sanitizeIngredientDrafts(
  drafts: ReverseBatchSnapshotState["ingredientDrafts"] | undefined,
): IngredientDraft[] {
  if (!drafts || drafts.length === 0) {
    return [];
  }

  const seen = new Set<string>();
  return drafts
    .map((draft) => {
      const id = draft.id.trim();
      if (!id || seen.has(id)) {
        return null;
      }

      seen.add(id);
      return {
        id,
        formula: draft.formula,
      };
    })
    .filter((item): item is IngredientDraft => !!item);
}

function sanitizeAttachedSymbols(
  attachedSymbols: string[] | undefined,
  activeSymbols: string[],
): string[] {
  if (!attachedSymbols || attachedSymbols.length === 0) {
    return [];
  }

  const activeSet = new Set(activeSymbols);
  const deduped = Array.from(new Set(attachedSymbols)).filter((symbol) =>
    activeSet.has(symbol),
  );

  return sortSymbolsByAtomicNumber(deduped);
}

function buildSolvedMassBySymbol(
  symbols: string[],
  analyses: IngredientDraftAnalysis[],
  ingredientMasses: Record<string, number>,
): Record<string, number> {
  const map: Record<string, number> = {};
  for (const symbol of symbols) {
    map[symbol] = 0;
  }

  for (const analysis of analyses) {
    if (!analysis.valid || !analysis.massFractionsBySymbol) {
      continue;
    }

    const ingredientMass = ingredientMasses[analysis.id] ?? 0;
    if (!Number.isFinite(ingredientMass) || ingredientMass <= 0) {
      continue;
    }

    for (const symbol of symbols) {
      const fraction = analysis.massFractionsBySymbol[symbol] ?? 0;
      map[symbol] += fraction * ingredientMass;
    }
  }

  for (const symbol of symbols) {
    if (Math.abs(map[symbol]) < 1e-10) {
      map[symbol] = 0;
    }
  }

  return map;
}

export default function ReverseBatchCalculator({
  initialSymbols,
  initialMassBySymbol,
  onCompositionChange,
  onSolvedCompositionChange,
  onReverseStateChange,
  restoreReverseState,
  restoreToken,
}: ReverseBatchCalculatorProps) {
  const normalizedInitialSymbols = useMemo(
    () => normalizeInitialSymbols(initialSymbols),
    [initialSymbols],
  );

  const [activeSymbols, setActiveSymbols] =
    useState<string[]>(normalizedInitialSymbols);
  const [massBySymbol, setMassBySymbol] = useState<Record<string, number>>(() =>
    sanitizeMassMap(normalizedInitialSymbols, initialMassBySymbol),
  );
  const [massInputBySymbol, setMassInputBySymbol] = useState<Record<string, string>>(() => {
    const initialMasses = sanitizeMassMap(normalizedInitialSymbols, initialMassBySymbol);
    return buildMassInputDraft(normalizedInitialSymbols, initialMasses);
  });
  const [attachedEnabled, setAttachedEnabled] = useState(false);
  const [attachedSymbols, setAttachedSymbols] = useState<string[]>([]);

  const [searchKeyword, setSearchKeyword] = useState("");
  const [inputMode, setInputMode] = useState<CompositionInputMode>("wt");
  const [modeValueBySymbol, setModeValueBySymbol] = useState<Record<string, string>>(() => {
    const initialMasses = sanitizeMassMap(normalizedInitialSymbols, initialMassBySymbol);
    const initialResult = calculateGlobalComposition(normalizedInitialSymbols, initialMasses);
    const nextDraft: Record<string, string> = {};

    for (const row of initialResult.rows) {
      nextDraft[row.symbol] = formatNumber(row.wtPercent, 4);
    }

    return nextDraft;
  });
  const [modeInputError, setModeInputError] = useState("");
  const [modeDraftDirty, setModeDraftDirty] = useState(false);

  const [ingredientDrafts, setIngredientDrafts] = useState<IngredientDraft[]>([]);
  const [anchorIngredientId, setAnchorIngredientId] = useState("");
  const [anchorMassInput, setAnchorMassInput] = useState("10");
  const [solveResult, setSolveResult] = useState<InverseSolveResult | null>(null);

  const skipIngredientAutofillAfterRestoreRef = useRef(false);
  const skipAnchorAutoselectAfterRestoreRef = useRef(false);

  const selectedSet = useMemo(() => new Set(activeSymbols), [activeSymbols]);
  const attachedSymbolSet = useMemo(
    () => new Set(attachedSymbols),
    [attachedSymbols],
  );

  const effectiveAttachedSymbols = useMemo(() => {
    if (!attachedEnabled) {
      return [];
    }

    return activeSymbols.filter((symbol) => attachedSymbolSet.has(symbol));
  }, [activeSymbols, attachedEnabled, attachedSymbolSet]);

  const solverSymbols = useMemo(() => {
    if (!attachedEnabled) {
      return activeSymbols;
    }

    return activeSymbols.filter((symbol) => !attachedSymbolSet.has(symbol));
  }, [activeSymbols, attachedEnabled, attachedSymbolSet]);

  const modeInputSymbols = useMemo(() => {
    if (!attachedEnabled) {
      return activeSymbols;
    }

    return solverSymbols;
  }, [activeSymbols, attachedEnabled, solverSymbols]);

  const filteredElements = useMemo(() => {
    const query = searchKeyword.trim().toLowerCase();
    if (!query) {
      return ELEMENT_LIST;
    }

    return ELEMENT_LIST.filter((element) => {
      const symbolMatch = element.symbol.toLowerCase().includes(query);
      const nameMatch = element.name.toLowerCase().includes(query);
      return symbolMatch || nameMatch;
    });
  }, [searchKeyword]);

  const compositionMassBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const symbol of activeSymbols) {
      const value = massBySymbol[symbol] ?? 0;
      map[symbol] = Number.isFinite(value) && value > 0 ? value : 0;
    }
    return map;
  }, [activeSymbols, massBySymbol]);

  const compositionResult = useMemo(
    () => calculateGlobalComposition(activeSymbols, compositionMassBySymbol),
    [activeSymbols, compositionMassBySymbol],
  );

  const solverMassBySymbol = useMemo(() => {
    const map: Record<string, number> = {};
    for (const symbol of solverSymbols) {
      const value = massBySymbol[symbol] ?? 0;
      map[symbol] = Number.isFinite(value) && value > 0 ? value : 0;
    }
    return map;
  }, [massBySymbol, solverSymbols]);

  const solverCompositionResult = useMemo(
    () => calculateGlobalComposition(solverSymbols, solverMassBySymbol),
    [solverMassBySymbol, solverSymbols],
  );

  const solverTargetWtMap = useMemo(() => {
    const map: Record<string, number> = {};
    for (const row of solverCompositionResult.rows) {
      map[row.symbol] = row.wtPercent;
    }

    const total = solverCompositionResult.rows.reduce(
      (sum, row) => sum + row.wtPercent,
      0,
    );

    return {
      map,
      total,
      diffFrom100: total - 100,
      isNear100:
        solverCompositionResult.totalMass > 0 &&
        Math.abs(total - 100) <= WT_SUM_TOLERANCE,
    };
  }, [solverCompositionResult]);

  useEffect(() => {
    if (skipIngredientAutofillAfterRestoreRef.current) {
      skipIngredientAutofillAfterRestoreRef.current = false;
      return;
    }

    setIngredientDrafts((previous) => {
      if (previous.length > 0 || activeSymbols.length === 0) {
        return previous;
      }

      return activeSymbols.slice(0, MAX_INGREDIENT_COUNT).map((symbol) => makeDraft(symbol));
    });
  }, [activeSymbols]);

  useEffect(() => {
    setAttachedSymbols((previous) => {
      const next = sanitizeAttachedSymbols(previous, activeSymbols);
      if (
        next.length === previous.length &&
        next.every((symbol, index) => symbol === previous[index])
      ) {
        return previous;
      }

      return next;
    });
  }, [activeSymbols]);

  useEffect(() => {
    if (skipAnchorAutoselectAfterRestoreRef.current) {
      skipAnchorAutoselectAfterRestoreRef.current = false;
      return;
    }

    if (ingredientDrafts.length === 0) {
      if (anchorIngredientId !== "") {
        setAnchorIngredientId("");
      }
      return;
    }

    if (!ingredientDrafts.some((item) => item.id === anchorIngredientId)) {
      setAnchorIngredientId(ingredientDrafts[0].id);
    }
  }, [anchorIngredientId, ingredientDrafts]);

  const compositionPayload = useMemo(
    () => ({
      selectedSymbols: activeSymbols,
      massBySymbol: compositionMassBySymbol,
      analysisSymbols: solverSymbols,
      attachedSymbols: effectiveAttachedSymbols,
      attachedEnabled,
    }),
    [
      activeSymbols,
      attachedEnabled,
      compositionMassBySymbol,
      effectiveAttachedSymbols,
      solverSymbols,
    ],
  );

  useEffect(() => {
    onCompositionChange?.(compositionPayload);
  }, [compositionPayload, onCompositionChange]);

  useEffect(() => {
    if (!restoreReverseState) {
      return;
    }

    const restoredSymbols = sanitizeSymbolList(restoreReverseState.activeSymbols);
    const restoredMassBySymbol = sanitizeMassMap(
      restoredSymbols,
      restoreReverseState.massBySymbol,
    );
    const restoredDrafts = sanitizeIngredientDrafts(
      restoreReverseState.ingredientDrafts,
    );
    const restoredAttachedSymbols = sanitizeAttachedSymbols(
      restoreReverseState.attachedSymbols,
      restoredSymbols,
    );

    const hasAnchor = restoredDrafts.some(
      (item) => item.id === restoreReverseState.anchorIngredientId,
    );

    skipIngredientAutofillAfterRestoreRef.current = true;
    skipAnchorAutoselectAfterRestoreRef.current = true;

    setSearchKeyword("");
    setActiveSymbols(restoredSymbols);
    setMassBySymbol(restoredMassBySymbol);
    setMassInputBySymbol(buildMassInputDraft(restoredSymbols, restoredMassBySymbol));
    setAttachedEnabled(restoreReverseState.attachedEnabled === true);
    setAttachedSymbols(restoredAttachedSymbols);
    setInputMode(restoreReverseState.inputMode);
    setModeValueBySymbol({ ...restoreReverseState.modeValueBySymbol });
    setModeInputError("");
    setModeDraftDirty(false);

    setIngredientDrafts(restoredDrafts);
    setAnchorIngredientId(
      hasAnchor ? restoreReverseState.anchorIngredientId : (restoredDrafts[0]?.id ?? ""),
    );
    setAnchorMassInput(restoreReverseState.anchorMassInput || "10");
    setSolveResult(null);
  }, [restoreReverseState, restoreToken]);

  const reverseStatePayload = useMemo<ReverseBatchSnapshotState>(
    () => ({
      activeSymbols,
      massBySymbol: compositionMassBySymbol,
      attachedEnabled,
      attachedSymbols: sanitizeAttachedSymbols(attachedSymbols, activeSymbols),
      inputMode,
      modeValueBySymbol: { ...modeValueBySymbol },
      ingredientDrafts: ingredientDrafts.map((draft) => ({
        id: draft.id,
        formula: draft.formula,
      })),
      anchorIngredientId,
      anchorMassInput,
    }),
    [
      activeSymbols,
      attachedEnabled,
      attachedSymbols,
      compositionMassBySymbol,
      inputMode,
      modeValueBySymbol,
      ingredientDrafts,
      anchorIngredientId,
      anchorMassInput,
    ],
  );

  useEffect(() => {
    onReverseStateChange?.(reverseStatePayload);
  }, [onReverseStateChange, reverseStatePayload]);

  const ingredientAnalyses = useMemo<IngredientDraftAnalysis[]>(() => {
    if (activeSymbols.length === 0) {
      return ingredientDrafts.map((draft) => ({
        id: draft.id,
        formula: draft.formula.trim(),
        valid: false,
        error: "请先在第一步选择目标元素。",
      }));
    }

    return ingredientDrafts.map((draft) => {
      const formula = draft.formula.trim();

      if (!formula) {
        return {
          id: draft.id,
          formula,
          valid: false,
          error: "请输入原料化学式。",
        };
      }

      try {
        const analysis = analyzeIngredientFormula(formula, activeSymbols);
        const massFractionsBySymbol = analysis.massFractionsBySymbol;
        const coveredMass = activeSymbols.reduce(
          (sum, symbol) => sum + (massFractionsBySymbol[symbol] ?? 0),
          0,
        );

        if (analysis.unsupportedSymbols.length > 0) {
          return {
            id: draft.id,
            formula,
            valid: false,
            unsupportedSymbols: analysis.unsupportedSymbols,
            error: `原料包含目标体系外元素: ${analysis.unsupportedSymbols.join(
              ", ",
            )}`,
          };
        }

        if (coveredMass <= 1e-10) {
          return {
            id: draft.id,
            formula,
            valid: false,
            error: "该原料不包含任何目标元素。",
          };
        }

        return {
          id: draft.id,
          formula: analysis.normalizedExpression,
          valid: true,
          massFractionsBySymbol,
        };
      } catch (error) {
        return {
          id: draft.id,
          formula,
          valid: false,
          error:
            error instanceof Error
              ? error.message
              : "化学式解析失败，请检查输入。",
        };
      }
    });
  }, [activeSymbols, ingredientDrafts]);

  const invalidIngredientCount = ingredientAnalyses.filter(
    (item) => !item.valid,
  ).length;

  const modeMassHint = useMemo(() => {
    if (inputMode !== "mass") {
      return "";
    }

    const missingSymbols = modeInputSymbols.filter(
      (symbol) => (compositionMassBySymbol[symbol] ?? 0) <= 0,
    );

    if (missingSymbols.length > 0) {
      return `以下元素质量未填: ${missingSymbols.join(", ")}。`;
    }

    return `当前元素质量和为 ${formatNumber(compositionResult.totalMass)} g。`;
  }, [
    compositionMassBySymbol,
    compositionResult.totalMass,
    inputMode,
    modeInputSymbols,
  ]);

  const blockReasons = useMemo(() => {
    const reasons: string[] = [];

    if (solverSymbols.length < 2) {
      reasons.push(
        attachedEnabled
          ? "启用附带元素后，参与逆向约束的元素不足 2 个，请取消部分附带标记。"
          : "至少需要 2 个目标元素。",
      );
    }

    if (solverCompositionResult.totalMass <= 0) {
      reasons.push("请先在元素体系输入中形成有效质量组成（总质量需大于 0）。");
    }

    if (solverCompositionResult.totalMass > 0 && !solverTargetWtMap.isNear100) {
      reasons.push("根据当前元素体系换算得到的 wt% 总和不为 100，无法计算。");
    }

    if (inputMode !== "mass" && modeDraftDirty) {
      reasons.push(
        `当前为 ${inputMode}% 输入模式，存在未应用改动，请先点击“应用 ${inputMode}% 输入到质量体系”。`,
      );
    }

    if (modeInputError) {
      reasons.push(modeInputError);
    }

    if (ingredientDrafts.length < MIN_INGREDIENT_COUNT) {
      reasons.push(`请至少添加 ${MIN_INGREDIENT_COUNT} 种原料。`);
    }

    if (ingredientDrafts.length > MAX_INGREDIENT_COUNT) {
      reasons.push(
        `原料数量最多支持 ${MAX_INGREDIENT_COUNT} 种，当前为 ${ingredientDrafts.length}。`,
      );
    }

    if (invalidIngredientCount > 0) {
      reasons.push(`存在 ${invalidIngredientCount} 条无效原料，请先修正。`);
    }

    if (!anchorIngredientId) {
      reasons.push("请先选择基准锚点原料。");
    }

    const anchorMass = parseMaybeNumber(anchorMassInput);
    if (anchorMass === null || anchorMass <= 0) {
      reasons.push("基准锚点质量必须大于 0 g。");
    }

    return reasons;
  }, [
    attachedEnabled,
    anchorIngredientId,
    anchorMassInput,
    ingredientDrafts.length,
    inputMode,
    invalidIngredientCount,
    modeDraftDirty,
    modeInputError,
    solverCompositionResult.totalMass,
    solverSymbols.length,
    solverTargetWtMap.isNear100,
  ]);

  const canSolve = blockReasons.length === 0;

  const toggleElement = (symbol: string) => {
    const isSelected = selectedSet.has(symbol);

    setActiveSymbols((previous) => {
      const next = new Set(previous);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      return sortSymbolsByAtomicNumber(Array.from(next));
    });

    setMassBySymbol((previous) => ({
      ...previous,
      ...(isSelected ? {} : { [symbol]: previous[symbol] ?? 0 }),
    }));

    setMassInputBySymbol((previous) => {
      if (isSelected) {
        const next = { ...previous };
        delete next[symbol];
        return next;
      }

      return {
        ...previous,
        [symbol]: previous[symbol] ?? "",
      };
    });

    setModeInputError("");
    setModeDraftDirty(false);
    setSolveResult(null);
  };

  const toggleAttachedMode = () => {
    setAttachedEnabled((previous) => !previous);
    setSolveResult(null);
  };

  const toggleAttachedSymbol = (symbol: string) => {
    if (!selectedSet.has(symbol)) {
      return;
    }

    setAttachedSymbols((previous) => {
      if (previous.includes(symbol)) {
        return previous.filter((item) => item !== symbol);
      }

      return sortSymbolsByAtomicNumber([...previous, symbol]);
    });
    setSolveResult(null);
  };

  const handleMassInput = (symbol: string, rawValue: string) => {
    setMassInputBySymbol((previous) => ({
      ...previous,
      [symbol]: rawValue,
    }));

    const trimmed = rawValue.trim();
    if (!trimmed) {
      setMassBySymbol((previous) => ({
        ...previous,
        [symbol]: 0,
      }));
      setSolveResult(null);
      return;
    }

    const parsed = parseMaybeNumber(rawValue);
    if (parsed !== null && parsed >= 0) {
      setMassBySymbol((previous) => ({
        ...previous,
        [symbol]: parsed,
      }));
    }

    setSolveResult(null);
  };

  const handleModeInput = (symbol: string, rawValue: string) => {
    setModeValueBySymbol((previous) => {
      const next: Record<string, string> = {
        ...previous,
        [symbol]: rawValue,
      };

      if (inputMode === "wt") {
        return fillSingleBlankWtValue(modeInputSymbols, next);
      }

      return next;
    });

    setModeDraftDirty(true);
    setSolveResult(null);
  };

  const applyModeInputToMass = () => {
    if (inputMode === "mass") {
      return;
    }

    try {
      if (modeInputSymbols.length === 0) {
        throw new Error("请先选择元素后再应用 wt% 或 at% 输入。");
      }

      const normalizedModeValues =
        inputMode === "wt"
          ? fillSingleBlankWtValue(modeInputSymbols, modeValueBySymbol)
          : { ...modeValueBySymbol };

      if (inputMode === "wt") {
        setModeValueBySymbol(normalizedModeValues);
      }

      const missingSymbols = modeInputSymbols.filter(
        (symbol) => (normalizedModeValues[symbol] ?? "").trim().length === 0,
      );
      if (missingSymbols.length > 0) {
        throw new Error(
          `以下元素未填写 ${inputMode}%: ${missingSymbols.join(
            ", ",
          )}。`,
        );
      }

      const numericValues: Record<string, number> = {};
      for (const symbol of modeInputSymbols) {
        const parsed = parseMaybeNumber(normalizedModeValues[symbol] ?? "");
        if (parsed === null || parsed < 0) {
          throw new Error(`元素 ${symbol} 的 ${inputMode}% 输入非法。`);
        }
        numericValues[symbol] = parsed;
      }

      const mappedMassBySymbol =
        inputMode === "wt"
          ? massMapFromWeightPercent(
            modeInputSymbols,
            numericValues,
            DEFAULT_INTERNAL_TOTAL_MASS,
          )
          : massMapFromAtomicPercent(
            modeInputSymbols,
            numericValues,
            DEFAULT_INTERNAL_TOTAL_MASS,
          );

      setMassBySymbol((previous) => ({
        ...previous,
        ...mappedMassBySymbol,
      }));
      setMassInputBySymbol((previous) => {
        const next = {
          ...previous,
        };
        for (const symbol of modeInputSymbols) {
          const value = mappedMassBySymbol[symbol] ?? 0;
          next[symbol] = value > 0 ? formatNumber(value, 6) : "";
        }

        return next;
      });
      setModeInputError("");
      setModeDraftDirty(false);
      setSolveResult(null);
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "输入模式换算失败，请检查输入。";
      setModeInputError(message);
    }
  };

  const clearCompositionInputs = () => {
    setSearchKeyword("");
    setActiveSymbols([]);
    setMassBySymbol({});
    setMassInputBySymbol({});
    setAttachedEnabled(false);
    setAttachedSymbols([]);
    setInputMode("wt");
    setModeValueBySymbol({});
    setModeInputError("");
    setModeDraftDirty(false);
    setSolveResult(null);
  };

  const addIngredient = () => {
    setIngredientDrafts((previous) => {
      if (previous.length >= MAX_INGREDIENT_COUNT) {
        return previous;
      }

      return [...previous, makeDraft("")];
    });
    setSolveResult(null);
  };

  const removeIngredient = (id: string) => {
    setIngredientDrafts((previous) => previous.filter((item) => item.id !== id));
    setSolveResult(null);
  };

  const updateIngredientFormula = (id: string, formula: string) => {
    setIngredientDrafts((previous) =>
      previous.map((item) => (item.id === id ? { ...item, formula } : item)),
    );
    setSolveResult(null);
  };

  const clearIngredientDrafts = () => {
    setIngredientDrafts([]);
    setAnchorIngredientId("");
    setSolveResult(null);
  };

  const fillPureElementIngredients = () => {
    setIngredientDrafts(
      activeSymbols.slice(0, MAX_INGREDIENT_COUNT).map((symbol) => makeDraft(symbol)),
    );
    setSolveResult(null);
  };

  const clearAnchorInputs = () => {
    setAnchorIngredientId("");
    setAnchorMassInput("");
    setSolveResult(null);
  };

  const handleSolve = () => {
    if (!canSolve) {
      setSolveResult({
        status: "invalid-input",
        message: "输入条件未满足，无法执行逆向配料计算。",
        diagnostics: blockReasons,
      });
      return;
    }

    const anchorMass = parseMaybeNumber(anchorMassInput);
    if (anchorMass === null || anchorMass <= 0) {
      setSolveResult({
        status: "invalid-input",
        message: "基准锚点质量必须大于 0 g。",
      });
      return;
    }

    const ingredients: IngredientMassFraction[] = ingredientAnalyses.map((row) => ({
      id: row.id,
      formula: row.formula,
      massFractionsBySymbol: row.massFractionsBySymbol ?? {},
    }));

    const result = solveInverseFormulation({
      selectedSymbols: solverSymbols,
      targetWtPercentBySymbol: solverTargetWtMap.map,
      ingredients,
      anchorIngredientId,
      anchorMass,
      wtTolerance: WT_SUM_TOLERANCE,
    });

    setSolveResult(result);

    if (result.status === "success") {
      const solvedMassBySymbol = buildSolvedMassBySymbol(
        activeSymbols,
        ingredientAnalyses,
        result.ingredientMasses,
      );

      onSolvedCompositionChange?.({
        selectedSymbols: [...activeSymbols],
        massBySymbol: solvedMassBySymbol,
        analysisSymbols: [...solverSymbols],
        attachedSymbols: [...effectiveAttachedSymbols],
        attachedEnabled,
      });

      setModeInputError("");
      setModeDraftDirty(false);
    }
  };

  const ingredientFormulaById = useMemo(() => {
    const map: Record<string, string> = {};
    ingredientAnalyses.forEach((analysis, index) => {
      const fallback = ingredientDrafts[index]?.formula?.trim() ?? "";
      map[analysis.id] = analysis.formula || fallback || `原料 ${index + 1}`;
    });
    return map;
  }, [ingredientAnalyses, ingredientDrafts]);

  const solvedTotalMass = useMemo(() => {
    if (!solveResult || solveResult.status !== "success") {
      return 0;
    }

    return Object.values(solveResult.ingredientMasses).reduce(
      (sum, value) => sum + value,
      0,
    );
  }, [solveResult]);

  return (
    <section className="rounded-2xl border border-neutral-300 bg-gray-50 p-4 md:p-5">
      <h2 className="text-lg font-medium text-neutral-900">逆向配料计算器</h2>
      <p className="mt-1 text-sm text-neutral-700">
        输入入口统一在本组件中：先建立元素体系，再按原料清单和锚点质量反推化合物称量质量。
      </p>

      <article className="mt-4 rounded-xl border border-neutral-300 bg-gray-50 p-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold text-neutral-900">第一步：元素体系输入（统一入口）</h3>
          <button
            type="button"
            onClick={clearCompositionInputs}
            className="rounded-md border border-amber-300/35 bg-amber-900/20 px-2 py-1 text-xs text-amber-100 transition hover:bg-amber-900/30"
          >
            全部清空
          </button>
        </div>

        <p className="mt-2 text-xs text-neutral-700">
          支持质量/wt/at 三模式输入；wt/at 映射按内部 100 g 进行换算，真实总质量在第四步求解后给出。
        </p>

        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-neutral-300 bg-gray-100 px-3 py-2">
          <p className="text-xs text-neutral-700">
            附带元素仅用于原料质量贡献；开启后将从逆向约束、化学式预测和三元相图中排除。
          </p>
          <button
            type="button"
            onClick={toggleAttachedMode}
            className={`rounded-md border px-3 py-1.5 text-xs transition ${
              attachedEnabled
                ? "border-emerald-300/50 bg-emerald-900/25 text-emerald-100"
                : "border-neutral-300 bg-gray-50 text-neutral-700 hover:border-neutral-500"
            }`}
          >
            {attachedEnabled ? "附带元素：已启用" : "附带元素：已关闭"}
          </button>
        </div>

        {attachedEnabled && effectiveAttachedSymbols.length > 0 && (
          <p className="mt-2 rounded-md border border-emerald-300/30 bg-emerald-900/20 px-3 py-2 text-xs text-emerald-100/90">
            当前附带元素：{effectiveAttachedSymbols.join(", ")}；参与逆向约束元素：
            {solverSymbols.join(", ") || "无"}
          </p>
        )}

        <div className="mt-3 rounded-xl border border-neutral-300 bg-gray-100 p-3">
          <label className="text-xs uppercase tracking-[0.2em] text-neutral-600">
            搜索元素（符号或名称）
          </label>
          <input
            value={searchKeyword}
            onChange={(event) => setSearchKeyword(event.target.value)}
            className="mt-2 w-full rounded-lg border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none transition focus:border-neutral-500"
            placeholder="例如 Fe, Oxygen, Si"
          />
          <div className="mt-3 flex flex-wrap gap-2">
            {activeSymbols.length === 0 ? (
              <span className="rounded bg-gray-200 px-2 py-1 text-xs text-neutral-600">
                当前未选元素
              </span>
            ) : (
              activeSymbols.map((symbol) => {
                const isAttached = attachedSymbolSet.has(symbol);

                return (
                  <span
                    key={symbol}
                    className="inline-flex items-center gap-1 rounded-full border border-neutral-300 bg-neutral-200 px-2 py-1 text-xs text-neutral-900"
                  >
                    <span>{symbol}</span>
                    {attachedEnabled && (
                      <button
                        type="button"
                        onClick={() => toggleAttachedSymbol(symbol)}
                        className={`rounded-full border px-2 py-0.5 text-[11px] transition ${
                          isAttached
                            ? "border-emerald-300/50 bg-emerald-900/30 text-emerald-100"
                            : "border-neutral-300 bg-gray-50 text-neutral-700 hover:border-neutral-400"
                        }`}
                        title={isAttached ? "取消附带标记" : "标记为附带元素"}
                      >
                        {isAttached ? "附带" : "主约束"}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => toggleElement(symbol)}
                      className="rounded-full border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 transition hover:border-neutral-400"
                      title="移除元素"
                    >
                      ×
                    </button>
                  </span>
                );
              })
            )}
          </div>
        </div>

        <div className="mt-3 max-h-[260px] overflow-auto rounded-xl border border-neutral-300 bg-gray-100 p-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {filteredElements.map((element) => {
              const checked = selectedSet.has(element.symbol);
              const isAttached = attachedSymbolSet.has(element.symbol);
              return (
                <label
                  key={element.symbol}
                  className="flex cursor-pointer items-center gap-2 rounded-lg border border-neutral-300 bg-gray-100 px-2 py-2 text-sm text-neutral-900 hover:border-neutral-400"
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleElement(element.symbol)}
                    className="h-4 w-4 accent-cyan-400"
                  />
                  <span className="font-semibold">{element.symbol}</span>
                  <span className="truncate text-xs text-neutral-600">{element.name}</span>
                  {attachedEnabled && checked && isAttached && (
                    <span className="ml-auto rounded border border-emerald-300/40 bg-emerald-900/25 px-1.5 py-0.5 text-[10px] text-emerald-100">
                      附带
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </div>

        <div className="mt-3 rounded-xl border border-neutral-300 bg-gray-100 p-3">
          <div className="flex flex-wrap gap-2">
            {(["mass", "wt", "at"] as CompositionInputMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => {
                  if (mode !== "mass") {
                    const nextDraft: Record<string, string> = {};
                    for (const row of compositionResult.rows) {
                      if (!modeInputSymbols.includes(row.symbol)) {
                        continue;
                      }

                      nextDraft[row.symbol] =
                        mode === "wt"
                          ? formatNumber(row.wtPercent, 4)
                          : formatNumber(row.atPercent, 4);
                    }
                    setModeValueBySymbol(nextDraft);
                  }

                  setInputMode(mode);
                  if (mode === "mass") {
                    setMassInputBySymbol((previous) => {
                      const next = {
                        ...previous,
                      };
                      for (const symbol of modeInputSymbols) {
                        if ((next[symbol] ?? "").trim()) {
                          continue;
                        }

                        const massValue = compositionMassBySymbol[symbol] ?? 0;
                        next[symbol] = massValue > 0 ? formatNumber(massValue, 6) : "";
                      }

                      return next;
                    });
                  }
                  setModeInputError("");
                  setModeDraftDirty(false);
                }}
                className={`rounded-md border px-3 py-1.5 text-xs transition ${
                  inputMode === mode
                    ? "border-neutral-400 bg-neutral-300 text-neutral-900"
                    : "border-neutral-300 bg-gray-50 text-neutral-600 hover:border-neutral-500"
                }`}
              >
                {mode === "mass" ? "质量" : mode === "wt" ? "wt%" : "at%"}
              </button>
            ))}
          </div>

          <p className="mt-3 text-sm font-medium text-neutral-900">{INPUT_MODE_LABEL[inputMode]}</p>

          {modeInputSymbols.length === 0 ? (
            <p className="mt-2 text-sm text-neutral-600">
              {activeSymbols.length === 0
                ? "请先在上方选择元素。"
                : "当前元素均标记为附带元素，已隐藏输入框。"}
            </p>
          ) : (
            <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {modeInputSymbols.map((symbol) => (
                <label
                  key={symbol}
                  className="rounded-lg border border-neutral-300 bg-gray-50 p-2"
                >
                  <div className="flex items-baseline justify-between text-xs text-neutral-600">
                    <span className="font-semibold text-neutral-900">
                      {symbol}
                    </span>
                    <span>{formatNumber(ELEMENTS[symbol].atomicWeight)} u</span>
                  </div>
                  <input
                    type="number"
                    min="0"
                    step="0.0001"
                    value={
                      inputMode === "mass"
                        ? massInputBySymbol[symbol] ?? ""
                        : modeValueBySymbol[symbol] ?? ""
                    }
                    onChange={(event) =>
                      inputMode === "mass"
                        ? handleMassInput(symbol, event.target.value)
                        : handleModeInput(symbol, event.target.value)
                    }
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                  />
                </label>
              ))}
            </div>
          )}

          {inputMode !== "mass" && (
            <button
              type="button"
              onClick={applyModeInputToMass}
              className="mt-3 w-full rounded-lg border border-neutral-400 bg-neutral-200 px-3 py-2 text-sm font-medium text-neutral-900 transition hover:bg-neutral-300"
            >
              应用 {inputMode}% 输入到质量体系
            </button>
          )}

          {inputMode === "mass" && modeMassHint && (
            <p className="mt-3 rounded-md border border-neutral-300 bg-gray-100 px-3 py-2 text-xs text-neutral-700">
              {modeMassHint}
            </p>
          )}

          {modeInputError && (
            <p className="mt-3 rounded-md border border-rose-300/40 bg-rose-900/20 px-3 py-2 text-sm text-rose-200">
              {modeInputError}
            </p>
          )}
        </div>

      </article>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <article className="rounded-xl border border-neutral-300 bg-gray-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">第二步：配置原料清单</h3>
            <button
              type="button"
              onClick={clearIngredientDrafts}
              className="rounded-md border border-amber-300/35 bg-amber-900/20 px-2 py-1 text-xs text-amber-100 transition hover:bg-amber-900/30"
            >
              全部清空
            </button>
          </div>

          <p className="mt-2 text-xs text-neutral-700">
            原料数量支持 {MIN_INGREDIENT_COUNT}-{MAX_INGREDIENT_COUNT} 种。
          </p>

          {ingredientDrafts.length === 0 && (
            <p className="mt-2 text-xs text-neutral-600">暂无原料，请先添加。</p>
          )}

          <div className="mt-2 space-y-2">
            {ingredientDrafts.map((row, index) => {
              const analysis = ingredientAnalyses[index];
              return (
                <div
                  key={row.id}
                  className="rounded-lg border border-neutral-300 bg-gray-50 p-2"
                >
                  <div className="flex items-center gap-2">
                    <input
                      value={row.formula}
                      onChange={(event) =>
                        updateIngredientFormula(row.id, event.target.value)
                      }
                      placeholder="例如 Fe2O3、SiO2、CaCO3"
                      className="w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                    />
                    <button
                      type="button"
                      onClick={() => removeIngredient(row.id)}
                      className="rounded-md border border-rose-300/35 bg-rose-900/20 px-2 py-1 text-xs text-rose-100 transition hover:bg-rose-900/30"
                    >
                      删除
                    </button>
                  </div>
                  {analysis?.valid ? (
                    <p className="mt-1 text-xs text-emerald-200/85">解析成功</p>
                  ) : (
                    <p className="mt-1 text-xs text-rose-200/90">
                      {analysis?.error ?? "请输入原料化学式。"}
                    </p>
                  )}
                </div>
              );
            })}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={addIngredient}
              disabled={ingredientDrafts.length >= MAX_INGREDIENT_COUNT}
              className="rounded-md border border-neutral-300 bg-neutral-200 px-3 py-1.5 text-xs text-neutral-900 transition hover:bg-neutral-300 disabled:cursor-not-allowed disabled:opacity-40"
            >
              + 添加原料
            </button>
            <button
              type="button"
              onClick={fillPureElementIngredients}
              className="rounded-md border border-neutral-300 bg-gray-100 px-3 py-1.5 text-xs text-neutral-700 transition hover:border-neutral-500"
            >
              按当前元素填充纯元素原料
            </button>
          </div>
        </article>

        <article className="rounded-xl border border-neutral-300 bg-gray-50 p-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">第三步：设定基准锚点</h3>
            <button
              type="button"
              onClick={clearAnchorInputs}
              className="rounded-md border border-amber-300/35 bg-amber-900/20 px-2 py-1 text-xs text-amber-100 transition hover:bg-amber-900/30"
            >
              全部清空
            </button>
          </div>

          <p className="mt-2 text-xs text-neutral-700">
            锚点可选纯元素或复合原料；系统会自动寻找由锚点独占的参考元素来反推总质量。
          </p>

          <div className="mt-2">
            <label className="text-xs text-neutral-600">选择锚点原料</label>
            <select
              value={anchorIngredientId}
              onChange={(event) => {
                setAnchorIngredientId(event.target.value);
                setSolveResult(null);
              }}
              disabled={ingredientDrafts.length === 0}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            >
              {ingredientDrafts.length === 0 ? (
                <option value="">请先添加原料</option>
              ) : (
                ingredientDrafts.map((row, index) => (
                  <option key={row.id} value={row.id}>
                    {ingredientFormulaById[row.id] || `原料 ${index + 1}`}
                  </option>
                ))
              )}
            </select>
          </div>

          <div className="mt-3">
            <label className="text-xs text-neutral-600">锚点实际称量质量 (g)</label>
            <input
              type="number"
              min="0"
              step="0.0001"
              value={anchorMassInput}
              onChange={(event) => {
                setAnchorMassInput(event.target.value);
                setSolveResult(null);
              }}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            />
          </div>
        </article>
      </div>

      <div className="mt-4 grid gap-4 xl:grid-cols-2">
        <article className="rounded-xl border border-neutral-300 bg-gray-50 p-3 xl:col-span-2">
          <h3 className="text-sm font-semibold text-neutral-900">第四步：计算与结果展示</h3>
          {attachedEnabled && effectiveAttachedSymbols.length > 0 && (
            <p className="mt-2 rounded-md border border-emerald-300/35 bg-emerald-900/20 px-3 py-2 text-xs text-emerald-100/90">
              本次逆向约束元素：{solverSymbols.join(", ") || "无"}；附带元素：
              {effectiveAttachedSymbols.join(", ")}（不参与目标约束）。
            </p>
          )}
          <button
            type="button"
            onClick={handleSolve}
            disabled={!canSolve}
            className="mt-2 w-full rounded-lg border border-neutral-400 bg-neutral-200 px-3 py-2 text-sm font-medium text-neutral-900 transition hover:bg-neutral-300 disabled:cursor-not-allowed disabled:border-neutral-300 disabled:bg-gray-200 disabled:text-neutral-500"
          >
            计算其余原料称量质量
          </button>

          {!canSolve && blockReasons.length > 0 && (
            <div className="mt-2 rounded-md border border-amber-300/35 bg-amber-900/20 px-3 py-2 text-xs text-amber-100">
              {blockReasons.map((reason, index) => (
                <p key={`${reason}-${index}`}>{reason}</p>
              ))}
            </div>
          )}

          {solveResult && solveResult.status !== "success" && (
            <div className="mt-3 rounded-md border border-rose-300/40 bg-rose-900/20 px-3 py-2 text-sm text-rose-100">
              <p className="font-semibold">此原料组合无法配比出目标体系</p>
              <p className="mt-1">{solveResult.message}</p>
              {solveResult.diagnostics && solveResult.diagnostics.length > 0 && (
                <div className="mt-1 space-y-1 text-xs text-rose-100/90">
                  {solveResult.diagnostics.map((item, index) => (
                    <p key={`${item}-${index}`}>- {item}</p>
                  ))}
                </div>
              )}
            </div>
          )}

          {solveResult && solveResult.status === "success" && (
            <div className="mt-3 space-y-3">
              <div className="rounded-md border border-emerald-300/35 bg-emerald-900/20 px-3 py-2 text-sm text-emerald-100">
                <p className="font-semibold">{solveResult.message}</p>
                <p className="mt-1 text-xs">
                  最大 wt% 偏差：{formatNumber(solveResult.maxAbsDelta, 6)}%
                </p>
                <p className="mt-1 text-xs">
                  计算后总质量：{formatNumber(solvedTotalMass, 6)} g
                </p>
                <p className="mt-1 text-xs text-emerald-100/90">
                  本次成功结果已同步到全局组成、化学式预测和三元相图模块。
                </p>
              </div>

              <div className="overflow-x-auto rounded-md border border-neutral-300">
                <table className="min-w-full text-left text-xs text-neutral-700 md:text-sm">
                  <thead>
                    <tr className="border-b border-neutral-300 text-neutral-800">
                      <th className="px-2 py-1">原料</th>
                      <th className="px-2 py-1">称量质量 (g)</th>
                      <th className="px-2 py-1">占总原料质量</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ingredientDrafts.map((item) => {
                      const mass = solveResult.ingredientMasses[item.id] ?? 0;
                      const ratio =
                        solvedTotalMass > 0 ? (100 * mass) / solvedTotalMass : 0;

                      return (
                        <tr key={item.id} className="border-t border-neutral-200">
                          <td className="px-2 py-1">
                            {ingredientFormulaById[item.id] || item.formula || item.id}
                          </td>
                          <td className="px-2 py-1">{formatNumber(mass, 6)}</td>
                          <td className="px-2 py-1">{formatNumber(ratio, 4)}%</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}




