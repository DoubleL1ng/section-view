import { describe, expect, it } from "vitest";
import * as XLSX from "xlsx";
import { exportEpmaWorkbook } from "./epmaExporter";
import type { EpmaCleanResult, EpmaFilterRules, EpmaParseResult } from "../types/epma";

describe("epma exporter", () => {
  it("builds workbook with required sheets", () => {
    const parsed: EpmaParseResult = {
      meta: { group: "R1790", sample: "R1790_0004_QNT" },
      elements: ["C", "Fe", "O"],
      warnings: [],
      records: [
        {
          pointNo: 1,
          sourceFileName: "R1790.txt",
          sourceFileIndex: 0,
          sourcePointKey: "R1790-1",
          massByElement: { O: 0.122, C: 6.001, Fe: 92.645 },
          atomByElement: { O: 0.3509, C: 23.0674, Fe: 76.5817 },
          totalMass: 98.768,
          totalAtom: 100,
          sourceBlockIndex: 0,
        },
      ],
    };

    const cleaned: EpmaCleanResult = {
      all: [
        {
          ...parsed.records[0],
          groupType: "normal",
          groupReason: "Total接近100",
          oxygenMode: "measured",
          qualityFlag: "measured",
          totalRaw: parsed.records[0].totalMass,
          totalUsed: parsed.records[0].totalMass,
          correctedMassByElement: { ...parsed.records[0].massByElement },
          estimatedOxygen: null,
          status: "retained",
          rejectReasons: [],
        },
        {
          ...parsed.records[0],
          pointNo: 3,
          massByElement: { O: 0.2, C: 6.001, Fe: 73.799 },
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "retained",
          rejectReasons: [],
        },
        {
          ...parsed.records[0],
          pointNo: 2,
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "rejected",
          rejectReasons: ["Fe 低于下限"],
        },
      ],
      retained: [
        {
          ...parsed.records[0],
          groupType: "normal",
          groupReason: "Total接近100",
          oxygenMode: "measured",
          qualityFlag: "measured",
          totalRaw: parsed.records[0].totalMass,
          totalUsed: parsed.records[0].totalMass,
          correctedMassByElement: { ...parsed.records[0].massByElement },
          estimatedOxygen: null,
          status: "retained",
          rejectReasons: [],
        },
        {
          ...parsed.records[0],
          pointNo: 3,
          massByElement: { O: 0.2, C: 6.001, Fe: 73.799 },
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "retained",
          rejectReasons: [],
        },
      ],
      rejected: [
        {
          ...parsed.records[0],
          pointNo: 2,
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "rejected",
          rejectReasons: ["Fe 低于下限"],
        },
      ],
      normalProcessed: [
        {
          ...parsed.records[0],
          groupType: "normal",
          groupReason: "Total接近100",
          oxygenMode: "measured",
          qualityFlag: "measured",
          totalRaw: parsed.records[0].totalMass,
          totalUsed: parsed.records[0].totalMass,
          correctedMassByElement: { ...parsed.records[0].massByElement },
          estimatedOxygen: null,
          status: "retained",
          rejectReasons: [],
        },
      ],
      specialProcessed: [
        {
          ...parsed.records[0],
          pointNo: 3,
          massByElement: { O: 0.2, C: 6.001, Fe: 73.799 },
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "retained",
          rejectReasons: [],
        },
        {
          ...parsed.records[0],
          pointNo: 2,
          groupType: "special",
          groupReason: "|Total-100|=20.000 > 2.000",
          oxygenMode: "estimated-by-difference",
          qualityFlag: "estimated",
          totalRaw: 80,
          totalUsed: 100,
          correctedMassByElement: { O: 20, C: 6.001, Fe: 73.999 },
          estimatedOxygen: 20,
          status: "rejected",
          rejectReasons: ["Fe 低于下限"],
        },
      ],
    };

    const rules: EpmaFilterRules = {
      totalMin: 98.5,
      totalMax: 101.5,
      elementMinBySymbol: { C: 0, Fe: 0, O: 0 },
      autoDetectSpecial: true,
      specialTotalDeviation: 2,
      specialCompensationMode: "by-difference",
      specialTotalBasis: "corrected",
    };

    const workbook = exportEpmaWorkbook(parsed, cleaned, rules);

    expect(workbook.SheetNames).toEqual([
      "Retained",
      "Rejected",
      "RawData",
      "Special",
    ]);

    const retainedHeader = XLSX.utils.sheet_to_json(workbook.Sheets.Retained, {
      header: 1,
    })[0] as string[];

    const forbiddenColumns = [
      "GroupType",
      "GroupReason",
      "QualityFlag",
      "Status",
      "RejectReasons",
    ];

    forbiddenColumns.forEach((column) => {
      expect(retainedHeader.includes(column)).toBe(false);
    });

    expect(retainedHeader.includes("SourceFile")).toBe(true);
    expect(retainedHeader.includes("SourcePointKey")).toBe(true);

    const retainedRows = XLSX.utils.sheet_to_json(workbook.Sheets.Retained) as Array<
      Record<string, string | number>
    >;
    const retainedSpecial = retainedRows.find((row) => Number(row.PointNo) === 3);
    expect(retainedSpecial).toBeTruthy();
    expect(Number(retainedSpecial?.Mass_O)).toBeCloseTo(20, 8);

    const sheetNames = ["Retained", "Rejected", "RawData", "Special"] as const;
    sheetNames.forEach((sheetName) => {
      const sheet = workbook.Sheets[sheetName];
      const cols = sheet["!cols"] as Array<{ wch?: number }>;
      const rows = sheet["!rows"] as Array<{ hpx?: number }>;

      expect(Array.isArray(cols)).toBe(true);
      expect(cols.length).toBeGreaterThan(0);
      cols.forEach((col) => {
        expect((col.wch ?? 0) >= 8).toBe(true);
        expect((col.wch ?? 0) <= 40).toBe(true);
      });

      expect(Array.isArray(rows)).toBe(true);
      expect(rows.length).toBeGreaterThan(1);
      expect((rows[0].hpx ?? 0) > (rows[1].hpx ?? 0)).toBe(true);
    });
  });
});
