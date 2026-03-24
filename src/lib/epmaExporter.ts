import * as XLSX from "xlsx";
import type { EpmaCleanResult, EpmaFilterRules, EpmaParseResult } from "../types/epma";

const MIN_COLUMN_WIDTH = 8;
const MAX_COLUMN_WIDTH = 40;
const HEADER_ROW_HEIGHT = 24;
const DATA_ROW_HEIGHT = 20;

function normalizeFileName(fileName: string): string {
  const trimmed = fileName.trim();
  if (!trimmed) {
    return "EPMA.xlsx";
  }
  return trimmed.toLowerCase().endsWith(".xlsx") ? trimmed : `${trimmed}.xlsx`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function valueLength(value: unknown): number {
  if (value === null || value === undefined) {
    return 0;
  }
  return String(value).length;
}

function applyWorksheetSizing(
  sheet: XLSX.WorkSheet,
  rows: Record<string, number | string>[],
): void {
  if (rows.length === 0) {
    return;
  }

  const headers = Object.keys(rows[0]);
  const cols = headers.map((header) => {
    const maxLength = rows.reduce((max, row) => {
      return Math.max(max, valueLength(row[header]));
    }, header.length);

    return {
      wch: clamp(maxLength + 2, MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH),
    };
  });

  sheet["!cols"] = cols;
  sheet["!rows"] = Array.from({ length: rows.length + 1 }, (_, index) => ({
    hpx: index === 0 ? HEADER_ROW_HEIGHT : DATA_ROW_HEIGHT,
  }));
}

function buildRawRows(parsed: EpmaParseResult, elements: string[]): Record<string, number | string>[] {
  return parsed.records.map((record) => {
    const row: Record<string, number | string> = {
      PointNo: record.pointNo,
      SourceFile: record.sourceFileName,
      SourcePointKey: record.sourcePointKey,
      TotalMass: record.totalMass,
      TotalAtom: record.totalAtom,
    };

    elements.forEach((symbol) => {
      row[`Mass_${symbol}`] = record.massByElement[symbol] ?? 0;
    });

    elements.forEach((symbol) => {
      row[`Atom_${symbol}`] = record.atomByElement[symbol] ?? 0;
    });

    return row;
  });
}

function buildExportRows(
  records: EpmaCleanResult["all"],
  elements: string[],
  options?: {
    useCorrectedMassForSpecial?: boolean;
  },
): Record<string, number | string>[] {
  const useCorrectedMassForSpecial = options?.useCorrectedMassForSpecial ?? false;

  return records.map((record) => {
    const row: Record<string, number | string> = {
      PointNo: record.pointNo,
      SourceFile: record.sourceFileName,
      SourcePointKey: record.sourcePointKey,
      OxygenMode: record.oxygenMode,
      TotalRaw: record.totalRaw,
      TotalUsed: record.totalUsed,
      TotalAtom: record.totalAtom,
      EstimatedOxygen: record.estimatedOxygen ?? "",
    };

    elements.forEach((symbol) => {
      const massValue =
        useCorrectedMassForSpecial && record.groupType === "special"
          ? record.correctedMassByElement[symbol] ?? 0
          : record.massByElement[symbol] ?? 0;
      row[`Mass_${symbol}`] = massValue;
    });

    elements.forEach((symbol) => {
      row[`CorrectedMass_${symbol}`] = record.correctedMassByElement[symbol] ?? 0;
    });

    elements.forEach((symbol) => {
      row[`Atom_${symbol}`] = record.atomByElement[symbol] ?? 0;
    });

    return row;
  });
}

export function exportEpmaWorkbook(
  parsed: EpmaParseResult,
  cleaned: EpmaCleanResult,
  _rules: EpmaFilterRules,
): XLSX.WorkBook {
  const elements = parsed.elements;

  const rawRows = buildRawRows(parsed, elements);
  const retainedRows = buildExportRows(cleaned.retained, elements, {
    useCorrectedMassForSpecial: true,
  });
  const rejectedRows = buildExportRows(cleaned.rejected, elements);
  const specialRows = buildExportRows(cleaned.specialProcessed, elements);

  const rawSheet = XLSX.utils.json_to_sheet(rawRows);
  const retainedSheet = XLSX.utils.json_to_sheet(retainedRows);
  const rejectedSheet = XLSX.utils.json_to_sheet(rejectedRows);
  const specialSheet = XLSX.utils.json_to_sheet(specialRows);

  applyWorksheetSizing(rawSheet, rawRows);
  applyWorksheetSizing(retainedSheet, retainedRows);
  applyWorksheetSizing(rejectedSheet, rejectedRows);
  applyWorksheetSizing(specialSheet, specialRows);

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, retainedSheet, "Retained");
  XLSX.utils.book_append_sheet(workbook, rejectedSheet, "Rejected");
  XLSX.utils.book_append_sheet(workbook, rawSheet, "RawData");
  XLSX.utils.book_append_sheet(workbook, specialSheet, "Special");

  return workbook;
}

export function downloadEpmaWorkbook(
  parsed: EpmaParseResult,
  cleaned: EpmaCleanResult,
  rules: EpmaFilterRules,
  fileName: string,
): void {
  const workbook = exportEpmaWorkbook(parsed, cleaned, rules);
  XLSX.writeFile(workbook, normalizeFileName(fileName));
}

export async function saveEpmaWorkbookAs(
  parsed: EpmaParseResult,
  cleaned: EpmaCleanResult,
  rules: EpmaFilterRules,
  fileName: string,
): Promise<void> {
  const workbook = exportEpmaWorkbook(parsed, cleaned, rules);
  const normalizedName = normalizeFileName(fileName);

  const pickerHost = globalThis as typeof globalThis & {
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{
        description?: string;
        accept: Record<string, string[]>;
      }>;
    }) => Promise<{
      createWritable: () => Promise<{
        write: (data: ArrayBuffer) => Promise<void>;
        close: () => Promise<void>;
      }>;
    }>;
  };

  if (typeof pickerHost.showSaveFilePicker === "function") {
    const handle = await pickerHost.showSaveFilePicker({
      suggestedName: normalizedName,
      types: [
        {
          description: "Excel Workbook",
          accept: {
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [".xlsx"],
          },
        },
      ],
    });

    const writable = await handle.createWritable();
    const data = XLSX.write(workbook, {
      type: "array",
      bookType: "xlsx",
    }) as ArrayBuffer;
    await writable.write(data);
    await writable.close();
    return;
  }

  XLSX.writeFile(workbook, normalizedName);
}
