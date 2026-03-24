export interface EpmaMeta {
  group?: string;
  sample?: string;
}

export interface EpmaPointRecord {
  pointNo: number;
  sourceFileName: string;
  sourceFileIndex: number;
  sourcePointKey: string;
  massByElement: Record<string, number>;
  atomByElement: Record<string, number>;
  totalMass: number;
  totalAtom: number;
  sourceBlockIndex: number;
}

export interface EpmaParseResult {
  meta: EpmaMeta;
  elements: string[];
  records: EpmaPointRecord[];
  warnings: string[];
}

export interface EpmaBatchFileInput {
  fileName: string;
  text: string;
}

export interface EpmaBatchParseResult {
  parsed: EpmaParseResult;
  totalFiles: number;
  successFiles: number;
  failedFiles: Array<{
    fileName: string;
    reason: string;
  }>;
}

export interface EpmaFilterRules {
  totalMin: number;
  totalMax: number;
  elementMinBySymbol: Record<string, number>;
  autoDetectSpecial: boolean;
  specialTotalDeviation: number;
  specialCompensationMode: "none" | "by-difference";
  specialTotalBasis: "raw" | "corrected";
}

export type EpmaGroupType = "normal" | "special";
export type EpmaOxygenMode = "measured" | "estimated-by-difference";
export type EpmaQualityFlag = "measured" | "estimated" | "unreliable";

export interface EpmaFilteredRecord extends EpmaPointRecord {
  status: "retained" | "rejected";
  rejectReasons: string[];
  groupType: EpmaGroupType;
  groupReason: string;
  oxygenMode: EpmaOxygenMode;
  qualityFlag: EpmaQualityFlag;
  totalRaw: number;
  totalUsed: number;
  correctedMassByElement: Record<string, number>;
  estimatedOxygen: number | null;
}

export interface EpmaCleanResult {
  all: EpmaFilteredRecord[];
  retained: EpmaFilteredRecord[];
  rejected: EpmaFilteredRecord[];
  normalProcessed: EpmaFilteredRecord[];
  specialProcessed: EpmaFilteredRecord[];
}
