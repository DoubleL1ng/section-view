import * as XLSX from "xlsx";
import { describe, expect, it } from "vitest";
import { parseTernaryWorkbook } from "./ternaryXlsxParser";

function toArrayBuffer(workbook: XLSX.WorkBook): ArrayBuffer {
  return XLSX.write(workbook, {
    type: "array",
    bookType: "xlsx",
  }) as ArrayBuffer;
}

describe("parseTernaryWorkbook", () => {
  it("prefers Retained sheet by default", () => {
    const workbook = XLSX.utils.book_new();
    const retained = XLSX.utils.json_to_sheet([
      {
        PointNo: 1,
        SourceFile: "R1790.txt",
        SourcePointKey: "R1790_0001",
        Mass_Fe: 57,
        Mass_O: 31,
        Mass_C: 12,
      },
    ]);

    XLSX.utils.book_append_sheet(workbook, retained, "Retained");
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([["x"]]), "RawData");

    const result = parseTernaryWorkbook(toArrayBuffer(workbook));

    expect(result.selectedSheet).toBe("Retained");
    expect(result.errors).toHaveLength(0);
    expect(result.samples).toHaveLength(1);
    expect(result.samples[0].symbols.sort()).toEqual(["C", "Fe", "O"]);
    expect(result.samples[0].sourceFile).toBe("R1790.txt");
  });

  it("uses requested sheet when provided", () => {
    const workbook = XLSX.utils.book_new();

    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet([
        {
          PointNo: 2,
          SourceFile: "R1812.txt",
          Mass_Fe: 61,
          Mass_O: 24,
          Mass_C: 15,
        },
      ]),
      "Special",
    );

    const result = parseTernaryWorkbook(toArrayBuffer(workbook), {
      sheetName: "special",
    });

    expect(result.selectedSheet).toBe("Special");
    expect(result.samples).toHaveLength(1);
  });

  it("reports error when Mass_ columns are missing", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet([
        {
          PointNo: 1,
          SourceFile: "R1790.txt",
          TotalRaw: 100,
        },
      ]),
      "Retained",
    );

    const result = parseTernaryWorkbook(toArrayBuffer(workbook));

    expect(result.samples).toHaveLength(0);
    expect(result.errors.some((error) => error.includes("Mass_"))).toBe(true);
  });

  it("skips rows with fewer than three positive element values", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet([
        {
          PointNo: 1,
          SourceFile: "R1790.txt",
          Mass_Fe: 80,
          Mass_O: 20,
          Mass_C: 0,
        },
        {
          PointNo: 2,
          SourceFile: "R1790.txt",
          Mass_Fe: 60,
          Mass_O: 30,
          Mass_C: 10,
        },
      ]),
      "Retained",
    );

    const result = parseTernaryWorkbook(toArrayBuffer(workbook));

    expect(result.samples).toHaveLength(1);
    expect(result.warnings.some((warning) => warning.includes("fewer than 3 valid elements"))).toBe(true);
  });
});
