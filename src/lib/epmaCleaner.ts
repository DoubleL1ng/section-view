import type {
  EpmaCleanResult,
  EpmaFilterRules,
  EpmaFilteredRecord,
  EpmaGroupType,
  EpmaPointRecord,
} from "../types/epma";

export const DEFAULT_EPMA_TOTAL_MIN = 98.5;
export const DEFAULT_EPMA_TOTAL_MAX = 101.5;
export const DEFAULT_EPMA_SPECIAL_TOTAL_DEVIATION = 2;

export function normalizeEpmaRules(
  rawRules: Partial<EpmaFilterRules> | undefined,
  elements: string[],
): EpmaFilterRules {
  const totalMin = Number.isFinite(rawRules?.totalMin)
    ? Number(rawRules?.totalMin)
    : DEFAULT_EPMA_TOTAL_MIN;
  const totalMax = Number.isFinite(rawRules?.totalMax)
    ? Number(rawRules?.totalMax)
    : DEFAULT_EPMA_TOTAL_MAX;

  const safeTotalMin = Math.min(totalMin, totalMax);
  const safeTotalMax = Math.max(totalMin, totalMax);

  const specialTotalDeviation = Number.isFinite(rawRules?.specialTotalDeviation)
    ? Math.max(0, Number(rawRules?.specialTotalDeviation))
    : DEFAULT_EPMA_SPECIAL_TOTAL_DEVIATION;

  const autoDetectSpecial =
    typeof rawRules?.autoDetectSpecial === "boolean" ? rawRules.autoDetectSpecial : true;

  const specialCompensationMode =
    rawRules?.specialCompensationMode === "none" ||
    rawRules?.specialCompensationMode === "by-difference"
      ? rawRules.specialCompensationMode
      : "by-difference";

  const specialTotalBasis =
    rawRules?.specialTotalBasis === "raw" || rawRules?.specialTotalBasis === "corrected"
      ? rawRules.specialTotalBasis
      : "corrected";

  const elementMinBySymbol: Record<string, number> = {};
  elements.forEach((symbol) => {
    const candidate = rawRules?.elementMinBySymbol?.[symbol];
    elementMinBySymbol[symbol] = Number.isFinite(candidate) ? Math.max(0, Number(candidate)) : 0;
  });

  return {
    totalMin: safeTotalMin,
    totalMax: safeTotalMax,
    elementMinBySymbol,
    autoDetectSpecial,
    specialTotalDeviation,
    specialCompensationMode,
    specialTotalBasis,
  };
}

function detectGroupType(record: EpmaPointRecord, rules: EpmaFilterRules): {
  groupType: EpmaGroupType;
  groupReason: string;
} {
  if (!rules.autoDetectSpecial) {
    return {
      groupType: "normal",
      groupReason: "自动分流关闭",
    };
  }

  const delta = Math.abs(record.totalMass - 100);
  if (delta > rules.specialTotalDeviation) {
    return {
      groupType: "special",
      groupReason: `|Total-100|=${delta.toFixed(3)} > ${rules.specialTotalDeviation.toFixed(3)}`,
    };
  }

  return {
    groupType: "normal",
    groupReason: "Total接近100",
  };
}

function estimateOxygenByDifference(record: EpmaPointRecord): number {
  const sumWithoutO = Object.entries(record.massByElement).reduce((sum, [symbol, value]) => {
    if (symbol === "O") {
      return sum;
    }
    return sum + (Number.isFinite(value) ? value : 0);
  }, 0);

  return Math.max(0, 100 - sumWithoutO);
}

function makeCorrectedMassMap(
  record: EpmaPointRecord,
  groupType: EpmaGroupType,
  rules: EpmaFilterRules,
): {
  correctedMassByElement: Record<string, number>;
  estimatedOxygen: number | null;
  oxygenMode: "measured" | "estimated-by-difference";
  qualityFlag: "measured" | "estimated" | "unreliable";
} {
  const correctedMassByElement = { ...record.massByElement };

  if (groupType !== "special" || rules.specialCompensationMode === "none") {
    return {
      correctedMassByElement,
      estimatedOxygen: null,
      oxygenMode: "measured",
      qualityFlag: "measured",
    };
  }

  const estimatedOxygen = estimateOxygenByDifference(record);
  correctedMassByElement.O = estimatedOxygen;

  return {
    correctedMassByElement,
    estimatedOxygen,
    oxygenMode: "estimated-by-difference",
    qualityFlag: "estimated",
  };
}

function evaluateRecord(record: EpmaPointRecord, rules: EpmaFilterRules): EpmaFilteredRecord {
  const routed = detectGroupType(record, rules);
  const corrected = makeCorrectedMassMap(record, routed.groupType, rules);

  const totalCorrected = Object.values(corrected.correctedMassByElement).reduce(
    (sum, value) => sum + (Number.isFinite(value) ? value : 0),
    0,
  );
  const totalUsed =
    routed.groupType === "special" && rules.specialTotalBasis === "corrected"
      ? totalCorrected
      : record.totalMass;

  const rejectReasons: string[] = [];

  if (totalUsed < rules.totalMin || totalUsed > rules.totalMax) {
    rejectReasons.push(
      `Total(${totalUsed.toFixed(3)}) 超出范围 [${rules.totalMin.toFixed(3)}, ${rules.totalMax.toFixed(3)}]`,
    );
  }

  Object.entries(rules.elementMinBySymbol).forEach(([symbol, minValue]) => {
    const valueUsed = corrected.correctedMassByElement[symbol] ?? record.massByElement[symbol] ?? 0;
    if (valueUsed < minValue) {
      rejectReasons.push(`${symbol} 低于下限 ${minValue.toFixed(3)} (当前 ${valueUsed.toFixed(3)})`);
    }
  });

  return {
    ...record,
    groupType: routed.groupType,
    groupReason: routed.groupReason,
    oxygenMode: corrected.oxygenMode,
    qualityFlag: corrected.qualityFlag,
    totalRaw: record.totalMass,
    totalUsed,
    correctedMassByElement: corrected.correctedMassByElement,
    estimatedOxygen: corrected.estimatedOxygen,
    status: rejectReasons.length === 0 ? "retained" : "rejected",
    rejectReasons,
  };
}

export function cleanEpmaRecords(
  records: EpmaPointRecord[],
  rawRules: Partial<EpmaFilterRules> | undefined,
  elements: string[],
): EpmaCleanResult {
  const rules = normalizeEpmaRules(rawRules, elements);
  const all = records.map((record) => evaluateRecord(record, rules));
  const retained = all.filter((record) => record.status === "retained");
  const rejected = all.filter((record) => record.status === "rejected");
  const normalProcessed = all.filter((record) => record.groupType === "normal");
  const specialProcessed = all.filter((record) => record.groupType === "special");

  return {
    all,
    retained,
    rejected,
    normalProcessed,
    specialProcessed,
  };
}
