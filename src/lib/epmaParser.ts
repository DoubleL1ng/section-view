import type {
  EpmaBatchFileInput,
  EpmaBatchParseResult,
  EpmaMeta,
  EpmaParseResult,
  EpmaPointRecord,
} from "../types/epma";

interface ParseOptions {
  sourceFileName?: string;
  sourceFileIndex?: number;
}

function parseNumbers(text: string): number[] {
  return text
    .trim()
    .split(/\s+/)
    .map((token) => Number.parseFloat(token))
    .filter((value) => Number.isFinite(value));
}

function parsePointHeader(line: string): number[] {
  const withoutPrefix = line.replace(/^Element\s+/, "");
  return withoutPrefix
    .trim()
    .split(/\s+/)
    .map((token) => Number.parseInt(token, 10))
    .filter((value) => Number.isInteger(value));
}

function parseElementRow(
  line: string,
  expectedLength: number,
): { symbol: string; values: number[] } | null {
  const trimmed = line.trim();
  const match = trimmed.match(/^([A-Z][a-z]?)\s+(.+)$/);
  if (!match) {
    return null;
  }

  const symbol = match[1];
  const values = parseNumbers(match[2]);
  if (values.length !== expectedLength) {
    return null;
  }

  return { symbol, values };
}

function parseMeta(text: string): EpmaMeta {
  const groupMatch = text.match(/Group\s*:\s*([^\r\n]+)/i);
  const sampleMatch = text.match(/Sample\s*:\s*([^\r\n]+)/i);

  return {
    group: groupMatch?.[1]?.trim(),
    sample: sampleMatch?.[1]?.trim(),
  };
}

function isDashLine(line: string): boolean {
  return /^-+$/.test(line.trim());
}

function sanitizeSourceToken(value: string): string {
  const token = value.trim().replace(/\.[^.]+$/, "");
  const cleaned = token.replace(/\s+/g, "_").replace(/[^a-zA-Z0-9_-]/g, "");
  return cleaned || "epma";
}

export function parseEpmaTxt(rawText: string, options?: ParseOptions): EpmaParseResult {
  const text = rawText.replace(/\u000c/g, "\n");
  const lines = text.split(/\r?\n/);
  const sourceFileName = options?.sourceFileName ?? "single-input.txt";
  const sourceFileIndex = options?.sourceFileIndex ?? 0;
  const meta = parseMeta(text);
  const sourceToken = sanitizeSourceToken(meta.sample ?? sourceFileName);

  const warnings: string[] = [];
  const records: EpmaPointRecord[] = [];
  const elementSet = new Set<string>();

  let blockIndex = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!/^Element\s+\d+/.test(line)) {
      continue;
    }

    const pointNos = parsePointHeader(line);
    if (pointNos.length === 0) {
      continue;
    }

    const massBySymbol: Record<string, number[]> = {};

    i += 1;
    while (i < lines.length && !isDashLine(lines[i])) {
      const current = lines[i].trim();
      if (current.length === 0 || /^\d+(\s+\d+)*$/.test(current)) {
        i += 1;
        continue;
      }

      const elementRow = parseElementRow(current, pointNos.length);
      if (elementRow) {
        massBySymbol[elementRow.symbol] = elementRow.values;
      }
      i += 1;
    }

    if (i >= lines.length || !isDashLine(lines[i])) {
      warnings.push(`第 ${blockIndex + 1} 个质量块没有找到分隔线，已跳过。`);
      continue;
    }

    i += 1;
    const totalMassLine = lines[i]?.trim() ?? "";
    if (!/^Total\s+/i.test(totalMassLine)) {
      warnings.push(`第 ${blockIndex + 1} 个质量块没有找到 Total 行，已跳过。`);
      continue;
    }
    const totalMassValues = parseNumbers(totalMassLine.replace(/^Total\s+/i, ""));
    if (totalMassValues.length !== pointNos.length) {
      warnings.push(`第 ${blockIndex + 1} 个质量块 Total 列数不匹配，已跳过。`);
      continue;
    }

    while (i < lines.length && !/^Atomic%\s+/i.test(lines[i].trim())) {
      i += 1;
    }

    if (i >= lines.length) {
      warnings.push(`第 ${blockIndex + 1} 个质量块之后没有找到 Atomic% 块，已跳过。`);
      continue;
    }

    const atomHeader = lines[i].trim();
    const atomPointNos = atomHeader
      .replace(/^Atomic%\s+/i, "")
      .trim()
      .split(/\s+/)
      .map((token) => Number.parseInt(token, 10))
      .filter((value) => Number.isInteger(value));

    if (atomPointNos.length !== pointNos.length) {
      warnings.push(`第 ${blockIndex + 1} 个 Atomic% 块列数不匹配，已跳过。`);
      continue;
    }

    const atomBySymbol: Record<string, number[]> = {};

    i += 1;
    while (i < lines.length && !isDashLine(lines[i])) {
      const current = lines[i].trim();
      if (current.length === 0 || /^\d+(\s+\d+)*$/.test(current)) {
        i += 1;
        continue;
      }

      const elementRow = parseElementRow(current, atomPointNos.length);
      if (elementRow) {
        atomBySymbol[elementRow.symbol] = elementRow.values;
      }
      i += 1;
    }

    if (i >= lines.length || !isDashLine(lines[i])) {
      warnings.push(`第 ${blockIndex + 1} 个 Atomic% 块没有找到分隔线，已跳过。`);
      continue;
    }

    i += 1;
    const totalAtomLine = lines[i]?.trim() ?? "";
    if (!/^Total\s+/i.test(totalAtomLine)) {
      warnings.push(`第 ${blockIndex + 1} 个 Atomic% 块没有找到 Total 行，已跳过。`);
      continue;
    }
    const totalAtomValues = parseNumbers(totalAtomLine.replace(/^Total\s+/i, ""));
    if (totalAtomValues.length !== atomPointNos.length) {
      warnings.push(`第 ${blockIndex + 1} 个 Atomic% 块 Total 列数不匹配，已跳过。`);
      continue;
    }

    for (let pointIndex = 0; pointIndex < pointNos.length; pointIndex += 1) {
      const massMap: Record<string, number> = {};
      const atomMap: Record<string, number> = {};

      Object.entries(massBySymbol).forEach(([symbol, values]) => {
        massMap[symbol] = values[pointIndex] ?? 0;
        elementSet.add(symbol);
      });

      Object.entries(atomBySymbol).forEach(([symbol, values]) => {
        atomMap[symbol] = values[pointIndex] ?? 0;
        elementSet.add(symbol);
      });

      records.push({
        pointNo: pointNos[pointIndex],
        sourceFileName,
        sourceFileIndex,
        sourcePointKey: `${sourceToken}-${pointNos[pointIndex]}`,
        massByElement: massMap,
        atomByElement: atomMap,
        totalMass: totalMassValues[pointIndex] ?? 0,
        totalAtom: totalAtomValues[pointIndex] ?? 0,
        sourceBlockIndex: blockIndex,
      });
    }

    blockIndex += 1;
  }

  records.sort((a, b) => a.pointNo - b.pointNo);

  return {
    meta,
    elements: Array.from(elementSet).sort(),
    records,
    warnings,
  };
}

export function parseEpmaTxtBatch(files: EpmaBatchFileInput[]): EpmaBatchParseResult {
  const allRecords: EpmaPointRecord[] = [];
  const allWarnings: string[] = [];
  const elementSet = new Set<string>();
  const failedFiles: EpmaBatchParseResult["failedFiles"] = [];

  let firstMeta: EpmaMeta = {};
  let successFiles = 0;

  files.forEach((file, index) => {
    try {
      const parsed = parseEpmaTxt(file.text, {
        sourceFileName: file.fileName,
        sourceFileIndex: index,
      });

      if (successFiles === 0) {
        firstMeta = parsed.meta;
      }

      parsed.records.forEach((record) => {
        allRecords.push({
          ...record,
          sourcePointKey: `${record.sourceFileIndex + 1}-${sanitizeSourceToken(record.sourceFileName)}-${record.pointNo}`,
        });
      });
      parsed.elements.forEach((symbol) => elementSet.add(symbol));
      parsed.warnings.forEach((warning) => allWarnings.push(`[${file.fileName}] ${warning}`));
      successFiles += 1;
    } catch (error) {
      failedFiles.push({
        fileName: file.fileName,
        reason: error instanceof Error ? error.message : "解析失败",
      });
    }
  });

  allRecords.sort((a, b) => {
    if (a.sourceFileIndex !== b.sourceFileIndex) {
      return a.sourceFileIndex - b.sourceFileIndex;
    }
    return a.pointNo - b.pointNo;
  });

  return {
    parsed: {
      meta: firstMeta,
      elements: Array.from(elementSet).sort(),
      records: allRecords,
      warnings: allWarnings,
    },
    totalFiles: files.length,
    successFiles,
    failedFiles,
  };
}
