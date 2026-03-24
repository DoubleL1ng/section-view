import { describe, expect, it } from "vitest";
import { parseEpmaTxt, parseEpmaTxtBatch } from "./epmaParser";

const SAMPLE_TXT = `Mass% and Atom       Group : R1790           Sample : R1790_0004_QNT   Page 1

Element             1        2

               1        2

O               0.122    0.154
C               6.001    7.164
Fe             92.645   94.546
----------------------------------------------------------
Total          98.768  101.864

Atomic%       1        2
O        0.3509   0.4175
C       23.0674  25.9453
Fe      76.5817  73.6372
------------------------------------------------------
Total  100.0000 100.0000
`;

describe("epma txt parser", () => {
  it("parses mass/atom rows into point records", () => {
    const parsed = parseEpmaTxt(SAMPLE_TXT);

    expect(parsed.meta.group).toContain("R1790");
    expect(parsed.meta.sample).toContain("R1790_0004_QNT");
    expect(parsed.records).toHaveLength(2);
    expect(parsed.elements).toEqual(["C", "Fe", "O"]);

    expect(parsed.records[0].pointNo).toBe(1);
    expect(parsed.records[0].massByElement.Fe).toBeCloseTo(92.645, 6);
    expect(parsed.records[0].atomByElement.C).toBeCloseTo(23.0674, 6);
    expect(parsed.records[0].totalMass).toBeCloseTo(98.768, 6);
    expect(parsed.records[0].sourceFileName).toBe("single-input.txt");
    expect(parsed.records[0].sourcePointKey).toContain("R1790_0004_QNT");
  });

  it("merges multiple files and preserves source tracking", () => {
    const batch = parseEpmaTxtBatch([
      { fileName: "A.txt", text: SAMPLE_TXT },
      { fileName: "B.txt", text: SAMPLE_TXT.replace(/R1790/g, "R1812") },
    ]);

    expect(batch.totalFiles).toBe(2);
    expect(batch.successFiles).toBe(2);
    expect(batch.failedFiles).toHaveLength(0);
    expect(batch.parsed.records).toHaveLength(4);
    expect(batch.parsed.records[0].sourceFileName).toBe("A.txt");
    expect(batch.parsed.records[2].sourceFileName).toBe("B.txt");
    expect(batch.parsed.records[0].sourcePointKey).toContain("1-A");
  });
});
