import { describe, expect, it } from "vitest";
import { cleanEpmaRecords, normalizeEpmaRules } from "./epmaCleaner";
import type { EpmaPointRecord } from "../types/epma";

const RECORDS: EpmaPointRecord[] = [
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
  {
    pointNo: 2,
    sourceFileName: "R1790.txt",
    sourceFileIndex: 0,
    sourcePointKey: "R1790-2",
    massByElement: { O: 0.154, C: 7.164, Fe: 94.546 },
    atomByElement: { O: 0.4175, C: 25.9453, Fe: 73.6372 },
    totalMass: 101.864,
    totalAtom: 100,
    sourceBlockIndex: 0,
  },
];

describe("epma cleaner", () => {
  it("filters by total range and element min thresholds", () => {
    const result = cleanEpmaRecords(
      RECORDS,
      {
        totalMin: 98.5,
        totalMax: 101.5,
        elementMinBySymbol: { C: 6.5 },
      },
      ["C", "Fe", "O"],
    );

    expect(result.retained).toHaveLength(0);
    expect(result.rejected).toHaveLength(2);
    expect(result.rejected[0].rejectReasons.join(" ")).toContain("C 低于下限");
    expect(result.rejected[1].rejectReasons.join(" ")).toContain("超出范围");
  });

    it("routes special records and estimates oxygen by difference", () => {
      const result = cleanEpmaRecords(
        [
          {
            pointNo: 10,
            sourceFileName: "R1812.txt",
            sourceFileIndex: 1,
            sourcePointKey: "R1812-10",
            massByElement: { C: 5, Fe: 75, O: 0.2 },
            atomByElement: { C: 10, Fe: 89, O: 1 },
            totalMass: 80.2,
            totalAtom: 100,
            sourceBlockIndex: 0,
          },
        ],
        {
          totalMin: 98.5,
          totalMax: 101.5,
          specialCompensationMode: "by-difference",
          specialTotalBasis: "corrected",
        },
        ["C", "Fe", "O"],
      );

      expect(result.specialProcessed).toHaveLength(1);
      expect(result.normalProcessed).toHaveLength(0);
      expect(result.specialProcessed[0].groupType).toBe("special");
      expect(result.specialProcessed[0].oxygenMode).toBe("estimated-by-difference");
      expect(result.specialProcessed[0].correctedMassByElement.O).toBeCloseTo(20, 8);
      expect(result.specialProcessed[0].totalUsed).toBeCloseTo(100, 8);
      expect(result.retained).toHaveLength(1);
    });

  it("normalizes invalid total bound order", () => {
    const rules = normalizeEpmaRules(
      {
        totalMin: 101.5,
        totalMax: 98.5,
      },
      ["C"],
    );

    expect(rules.totalMin).toBe(98.5);
    expect(rules.totalMax).toBe(101.5);
    expect(rules.elementMinBySymbol.C).toBe(0);
      expect(rules.autoDetectSpecial).toBe(true);
      expect(rules.specialCompensationMode).toBe("by-difference");
      expect(rules.specialTotalBasis).toBe("corrected");
  });
});
