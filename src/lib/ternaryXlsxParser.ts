import * as XLSX from "xlsx";
import { ELEMENTS } from "../data/elements";

const DEFAULT_SHEET_NAME = "Retained";

export interface TernaryImportedSample {
  name: string;
  sourceFile: string;
  symbols: string[];
  wtBySymbol: Record<string, number>;
  sourceRow: number;
}

export interface TernaryWorkbookParseResult {
  availableSheets: string[];
  selectedSheet: string;
  samples: TernaryImportedSample[];
  warnings: string[];
  errors: string[];
}

interface ParseWorkbookOptions {
  sheetName?: string;
}

function toNonEmptyString(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  const trimmed = value.trim();
  return trimmed;
}

function normalizeSourceFile(sourceFile: string): string {
  const trimmed = sourceFile.trim();
  return trimmed || "Imported Sample";
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : null;
  }

  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number.parseFloat(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function pickSheetName(
  availableSheets: string[],
  requestedSheetName?: string,
): { selectedSheet: string; errors: string[] } {
  const errors: string[] = [];

  if (availableSheets.length === 0) {
    return {
      selectedSheet: "",
      errors: ["Workbook has no available sheets."],
    };
  }

  if (requestedSheetName) {
    const direct = availableSheets.find((name) => name === requestedSheetName);
    if (direct) {
      return { selectedSheet: direct, errors };
    }

    const insensitive = availableSheets.find(
      (name) => name.toLowerCase() === requestedSheetName.toLowerCase(),
    );
    if (insensitive) {
      return { selectedSheet: insensitive, errors };
    }

    errors.push(`Sheet ${requestedSheetName} was not found.`);
  }

  const retained = availableSheets.find((name) => name.toLowerCase() === DEFAULT_SHEET_NAME.toLowerCase());
  if (retained) {
    return { selectedSheet: retained, errors };
  }

  return {
    selectedSheet: availableSheets[0],
    errors,
  };
}

function buildSampleName(
  sourceFile: string,
  sourcePointKey: string,
  pointNo: number | null,
  rowNumber: number,
): string {
  const base = sourceFile || "Imported Sample";
  if (sourcePointKey) {
    return `${base} - ${sourcePointKey}`;
  }
  if (pointNo !== null) {
    return `${base} - Point ${pointNo}`;
  }
  return `${base} - Row ${rowNumber}`;
}

export function parseTernaryWorkbook(
  arrayBuffer: ArrayBuffer,
  options?: ParseWorkbookOptions,
): TernaryWorkbookParseResult {
  const workbook = XLSX.read(arrayBuffer, {
    type: "array",
    cellDates: false,
  });

  const availableSheets = workbook.SheetNames;
  const { selectedSheet, errors } = pickSheetName(availableSheets, options?.sheetName);
  const warnings: string[] = [];

  if (!selectedSheet) {
    return {
      availableSheets,
      selectedSheet,
      samples: [],
      warnings,
      errors,
    };
  }

  const sheet = workbook.Sheets[selectedSheet];
  if (!sheet) {
    return {
      availableSheets,
      selectedSheet,
      samples: [],
      warnings,
      errors: [...errors, `Sheet ${selectedSheet} does not exist.`],
    };
  }

  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
    defval: null,
    raw: true,
  });

  const firstRow = rows[0] ?? {};
  const massColumns = Object.keys(firstRow).filter((key) => key.startsWith("Mass_"));

  if (massColumns.length === 0) {
    return {
      availableSheets,
      selectedSheet,
      samples: [],
      warnings,
      errors: [...errors, `Sheet ${selectedSheet} has no Mass_ columns.`],
    };
  }

  const samples: TernaryImportedSample[] = [];

  rows.forEach((row, rowIndex) => {
    const rowNumber = rowIndex + 2;
    const massBySymbol: Record<string, number> = {};

    massColumns.forEach((columnName) => {
      const rawSymbol = columnName.slice("Mass_".length).trim();
      if (!rawSymbol || !ELEMENTS[rawSymbol]) {
        return;
      }

      const value = toNumber(row[columnName]);
      if (value === null) {
        return;
      }

      if (value < 0) {
        warnings.push(`Row ${rowNumber}: ${columnName} is negative and was treated as 0.`);
        return;
      }

      if (value === 0) {
        return;
      }

      massBySymbol[rawSymbol] = value;
    });

    const symbols = Object.keys(massBySymbol);
    if (symbols.length < 3) {
      if (symbols.length > 0) {
        warnings.push(`Row ${rowNumber}: fewer than 3 valid elements, skipped.`);
      }
      return;
    }

    const totalMass = symbols.reduce((sum, symbol) => sum + massBySymbol[symbol], 0);
    if (totalMass <= 0) {
      warnings.push(`Row ${rowNumber}: total mass is <= 0, skipped.`);
      return;
    }

    const wtBySymbol: Record<string, number> = {};
    symbols.forEach((symbol) => {
      wtBySymbol[symbol] = (massBySymbol[symbol] / totalMass) * 100;
    });

    const sourceFile = toNonEmptyString(row.SourceFile);
    const sourcePointKey = toNonEmptyString(row.SourcePointKey);
    const pointNo = toNumber(row.PointNo);
    const normalizedSourceFile = normalizeSourceFile(sourceFile);

    samples.push({
      name: buildSampleName(sourceFile, sourcePointKey, pointNo, rowNumber),
      sourceFile: normalizedSourceFile,
      symbols,
      wtBySymbol,
      sourceRow: rowNumber,
    });
  });

  if (samples.length === 0 && warnings.length === 0) {
    warnings.push(`Sheet ${selectedSheet} has no usable ternary rows.`);
  }

  return {
    availableSheets,
    selectedSheet,
    samples,
    warnings,
    errors,
  };
}
