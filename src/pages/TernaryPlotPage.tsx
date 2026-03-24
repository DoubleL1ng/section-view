import { type ChangeEvent, useMemo, useState } from "react";
import { ELEMENT_LIST, ELEMENTS } from "../data/elements";
import TernaryChartCard, {
  type TernaryChartSample,
  type TernaryCoordinate,
  type TernaryRegion,
  type TernaryTieLine,
} from "../components/TernaryChartCard";
import {
  buildTernaryPoints,
  calculateGlobalComposition,
  combinationCount,
  formatNumber,
  generateTernaryCombinations,
  massMapFromWeightPercent,
} from "../lib/chemistry";
import { parseTernaryWorkbook, type TernaryImportedSample } from "../lib/ternaryXlsxParser";
import type { TernaryNormalizationMode, TernaryPoint } from "../types/chemistry";

interface InputRow {
  id: string;
  symbol: string;
  wtInput: string;
}

interface SavedSample {
  id: string;
  name: string;
  sourceFile: string;
  createdAt: string;
  symbols: string[];
  wtBySymbol: Record<string, number>;
  visible: boolean;
}

interface ParsedInputResult {
  symbols: string[];
  wtBySymbol: Record<string, number>;
  errors: string[];
  warnings: string[];
}

const WT_SUM_WARNING_TOLERANCE = 0.1;
const STRICT_COORDINATE_TOLERANCE = 1e-6;

const INITIAL_ROWS: InputRow[] = [
  { id: "row-fe", symbol: "Fe", wtInput: "58" },
  { id: "row-c", symbol: "C", wtInput: "30" },
  { id: "row-o", symbol: "O", wtInput: "12" },
];

const DEFAULT_TIE_LINES_TEXT = `[
  {
    "label": "L1",
    "group": "结线组",
    "start": { "a": 70, "b": 20, "c": 10 },
    "end": { "a": 40, "b": 30, "c": 30 },
    "dash": "solid",
    "width": 1.5
  }
]`;

const DEFAULT_REGIONS_TEXT = `[
  {
    "label": "示例多相区",
    "group": "多相区组",
    "vertices": [
      { "a": 65, "b": 20, "c": 15 },
      { "a": 45, "b": 35, "c": 20 },
      { "a": 55, "b": 15, "c": 30 }
    ],
    "opacity": 0.45
  }
]`;

const SOURCE_FILE_COLORS = [
  "#1f77b4",
  "#d62728",
  "#2ca02c",
  "#ff7f0e",
  "#17becf",
  "#8c564b",
  "#e377c2",
  "#7f7f7f",
  "#bcbd22",
  "#9467bd",
  "#393b79",
  "#637939",
  "#8c6d31",
  "#843c39",
  "#7b4173",
  "#3182bd",
  "#31a354",
  "#756bb1",
  "#636363",
  "#e41a1c",
  "#377eb8",
  "#4daf4a",
  "#984ea3",
  "#ff7f00",
];

function normalizeSourceFileKey(sourceFile: string): string {
  const trimmed = sourceFile.trim();
  if (!trimmed) {
    return "imported sample";
  }
  return trimmed.toLowerCase();
}

function colorByIndex(index: number): string {
  if (index < SOURCE_FILE_COLORS.length) {
    return SOURCE_FILE_COLORS[index];
  }

  const hue = (index * 47) % 360;
  return `hsl(${hue}, 62%, 46%)`;
}

function normalizeTripletTo100(values: [number, number, number]): [number, number, number] {
  const sum = values[0] + values[1] + values[2];
  if (sum <= 0) {
    return [0, 0, 0];
  }

  const normalized: [number, number, number] = [
    (values[0] / sum) * 100,
    (values[1] / sum) * 100,
    (values[2] / sum) * 100,
  ];

  const normalizedSum = normalized[0] + normalized[1] + normalized[2];
  const diff = 100 - normalizedSum;

  let maxIndex = 0;
  if (normalized[1] > normalized[maxIndex]) {
    maxIndex = 1;
  }
  if (normalized[2] > normalized[maxIndex]) {
    maxIndex = 2;
  }

  normalized[maxIndex] += diff;
  return normalized;
}

function makeRow(): InputRow {
  return {
    id: `row-${Math.random().toString(36).slice(2, 10)}`,
    symbol: "",
    wtInput: "",
  };
}

function isValidCoordinate(raw: unknown): raw is TernaryCoordinate {
  if (typeof raw !== "object" || raw === null) {
    return false;
  }

  const value = raw as Record<string, unknown>;
  const a = value.a;
  const b = value.b;
  const c = value.c;

  if (typeof a !== "number" || typeof b !== "number" || typeof c !== "number") {
    return false;
  }

  if (!Number.isFinite(a) || !Number.isFinite(b) || !Number.isFinite(c)) {
    return false;
  }

  if (a < 0 || b < 0 || c < 0) {
    return false;
  }

  return Math.abs(a + b + c - 100) <= STRICT_COORDINATE_TOLERANCE;
}

function parseTieLinesText(rawText: string): { tieLines: TernaryTieLine[]; errors: string[] } {
  const tieLines: TernaryTieLine[] = [];
  const errors: string[] = [];

  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!Array.isArray(parsed)) {
      return { tieLines, errors: ["结线输入必须是 JSON 数组。"] };
    }

    parsed.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`第 ${index + 1} 条结线的数据结构无效。`);
        return;
      }

      const row = item as Record<string, unknown>;
      const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : `L${index + 1}`;
      const group = typeof row.group === "string" && row.group.trim() ? row.group.trim() : "结线组";
      const dash = row.dash === "dash" || row.dash === "dot" || row.dash === "solid" ? row.dash : "solid";
      const width = typeof row.width === "number" && Number.isFinite(row.width) && row.width > 0 ? row.width : 1.4;

      if (!isValidCoordinate(row.start)) {
        errors.push(`结线 ${label} 的起点坐标无效，或 a+b+c 不等于 100。`);
        return;
      }

      if (!isValidCoordinate(row.end)) {
        errors.push(`结线 ${label} 的终点坐标无效，或 a+b+c 不等于 100。`);
        return;
      }

      tieLines.push({
        id: `line-${index}-${label}`,
        label,
        group,
        start: row.start,
        end: row.end,
        dash,
        width,
      });
    });
  } catch {
    errors.push("结线 JSON 解析失败。请检查格式。");
  }

  return { tieLines, errors };
}

function parseRegionsText(rawText: string): { regions: TernaryRegion[]; errors: string[] } {
  const regions: TernaryRegion[] = [];
  const errors: string[] = [];

  try {
    const parsed = JSON.parse(rawText) as unknown;
    if (!Array.isArray(parsed)) {
      return { regions, errors: ["多相区输入必须是 JSON 数组。"] };
    }

    parsed.forEach((item, index) => {
      if (typeof item !== "object" || item === null) {
        errors.push(`第 ${index + 1} 个多相区的数据结构无效。`);
        return;
      }

      const row = item as Record<string, unknown>;
      const label = typeof row.label === "string" && row.label.trim() ? row.label.trim() : `多相区 ${index + 1}`;
      const group = typeof row.group === "string" && row.group.trim() ? row.group.trim() : "多相区组";
      const opacity =
        typeof row.opacity === "number" && Number.isFinite(row.opacity) && row.opacity >= 0 && row.opacity <= 1
          ? row.opacity
          : 0.45;

      if (!Array.isArray(row.vertices) || row.vertices.length < 3) {
        errors.push(`多相区 ${label} 至少需要 3 个顶点。`);
        return;
      }

      const vertices: TernaryCoordinate[] = [];
      row.vertices.forEach((vertex, vertexIndex) => {
        if (!isValidCoordinate(vertex)) {
          errors.push(`多相区 ${label} 的第 ${vertexIndex + 1} 个顶点无效，或 a+b+c 不等于 100。`);
          return;
        }
        vertices.push(vertex);
      });

      if (vertices.length < 3) {
        return;
      }

      regions.push({
        id: `region-${index}-${label}`,
        label,
        group,
        vertices,
        opacity,
      });
    });
  } catch {
    errors.push("多相区 JSON 解析失败。请检查格式。");
  }

  return { regions, errors };
}

function parseInputRows(rows: InputRow[]): ParsedInputResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const symbols: string[] = [];
  const wtBySymbol: Record<string, number> = {};
  const seen = new Set<string>();

  rows.forEach((row, index) => {
    const rowText = `第 ${index + 1} 行`;
    const symbol = row.symbol.trim();

    if (!symbol) {
      errors.push(`${rowText}：元素符号不能为空。`);
      return;
    }

    if (!ELEMENTS[symbol]) {
      errors.push(`${rowText}：无效元素符号 ${symbol}。`);
      return;
    }

    if (seen.has(symbol)) {
      errors.push(`${rowText}：元素 ${symbol} 重复。`);
      return;
    }

    const wt = Number.parseFloat(row.wtInput);
    if (!Number.isFinite(wt)) {
      errors.push(`${rowText}：wt% 不是有效数字。`);
      return;
    }

    if (wt < 0) {
      errors.push(`${rowText}：wt% 必须大于等于 0。`);
      return;
    }

    seen.add(symbol);
    symbols.push(symbol);
    wtBySymbol[symbol] = wt;
  });

  if (symbols.length < 3) {
    errors.push("三元相图至少需要 3 个不重复元素。");
  }

  const wtSum = Object.values(wtBySymbol).reduce((sum, value) => sum + value, 0);
  if (wtSum <= 0) {
    errors.push("总 wt% 必须大于 0。");
  }

  if (Math.abs(wtSum - 100) > WT_SUM_WARNING_TOLERANCE) {
    warnings.push(`当前 wt% 总和为 ${formatNumber(wtSum, 4)}，绘图前将归一化到 100。`);
  }

  return {
    symbols,
    wtBySymbol,
    errors,
    warnings,
  };
}

function computePointCoordinates(
  point: TernaryPoint,
  sampleMassBySymbol: Record<string, number>,
  sampleMolesBySymbol: Record<string, number>,
): Pick<TernaryChartSample, "atPercent" | "wtPercent" | "hasAtCoordinate" | "hasWtCoordinate"> {
  const [aSymbol, bSymbol, cSymbol] = point.elements;

  const localMoles: [number, number, number] = [
    sampleMolesBySymbol[aSymbol] ?? 0,
    sampleMolesBySymbol[bSymbol] ?? 0,
    sampleMolesBySymbol[cSymbol] ?? 0,
  ];
  const localAtSum = localMoles[0] + localMoles[1] + localMoles[2];

  const localMasses: [number, number, number] = [
    sampleMassBySymbol[aSymbol] ?? 0,
    sampleMassBySymbol[bSymbol] ?? 0,
    sampleMassBySymbol[cSymbol] ?? 0,
  ];
  const localWtSum = localMasses[0] + localMasses[1] + localMasses[2];

  return {
    atPercent: normalizeTripletTo100(localMoles),
    wtPercent: normalizeTripletTo100(localMasses),
    hasAtCoordinate: localAtSum > 0,
    hasWtCoordinate: localWtSum > 0,
  };
}

export default function TernaryPlotPage() {
  const [rows, setRows] = useState<InputRow[]>(INITIAL_ROWS);
  const [normalizationMode, setNormalizationMode] = useState<TernaryNormalizationMode>("at");
  const [samples, setSamples] = useState<SavedSample[]>([]);
  const [importedSampleIds, setImportedSampleIds] = useState<string[]>([]);
  const [newSampleName, setNewSampleName] = useState("");
  const [message, setMessage] = useState("");
  const [importFileName, setImportFileName] = useState("");
  const [importWorkbookBuffer, setImportWorkbookBuffer] = useState<ArrayBuffer | null>(null);
  const [availableImportSheets, setAvailableImportSheets] = useState<string[]>([]);
  const [selectedImportSheet, setSelectedImportSheet] = useState("");
  const [importWarnings, setImportWarnings] = useState<string[]>([]);
  const [importErrors, setImportErrors] = useState<string[]>([]);
  const [importSummary, setImportSummary] = useState("");

  const [figureCondition, setFigureCondition] = useState("10 GPa");
  const [aMin, setAMin] = useState(0);
  const [bMin, setBMin] = useState(0);
  const [cMin, setCMin] = useState(0);
  const [enableTieLines, setEnableTieLines] = useState(false);
  const [enableRegions, setEnableRegions] = useState(false);
  const [tieLinesText, setTieLinesText] = useState(DEFAULT_TIE_LINES_TEXT);
  const [regionsText, setRegionsText] = useState(DEFAULT_REGIONS_TEXT);

  const parsed = useMemo(() => parseInputRows(rows), [rows]);
  const parsedTieLines = useMemo(() => parseTieLinesText(tieLinesText), [tieLinesText]);
  const parsedRegions = useMemo(() => parseRegionsText(regionsText), [regionsText]);

  const activeTieLines = enableTieLines ? parsedTieLines.tieLines : [];
  const activeRegions = enableRegions ? parsedRegions.regions : [];

  const optionalLayerErrors = [
    ...(enableTieLines ? parsedTieLines.errors : []),
    ...(enableRegions ? parsedRegions.errors : []),
  ];

  const currentComputed = useMemo(() => {
    if (parsed.errors.length > 0) {
      return null;
    }

    try {
      const massBySymbol = massMapFromWeightPercent(parsed.symbols, parsed.wtBySymbol, 100);
      const globalResult = calculateGlobalComposition(parsed.symbols, massBySymbol);
      const molesBySymbol: Record<string, number> = {};
      for (const row of globalResult.rows) {
        molesBySymbol[row.symbol] = row.moles;
      }

      const points = buildTernaryPoints(
        generateTernaryCombinations(parsed.symbols),
        globalResult,
      );

      return {
        massBySymbol,
        molesBySymbol,
        points,
      };
    } catch (error) {
      return {
        error:
          error instanceof Error ? error.message : "wt% 输入无法完成换算。",
      };
    }
  }, [parsed]);

  const sampleComputed = useMemo(() => {
    return samples
      .map((sample) => {
        try {
          const massBySymbol = massMapFromWeightPercent(sample.symbols, sample.wtBySymbol, 100);
          const globalResult = calculateGlobalComposition(sample.symbols, massBySymbol);
          const molesBySymbol: Record<string, number> = {};
          for (const row of globalResult.rows) {
            molesBySymbol[row.symbol] = row.moles;
          }

          return {
            ...sample,
            symbolSet: new Set(sample.symbols),
            massBySymbol,
            molesBySymbol,
          };
        } catch {
          return null;
        }
      })
      .filter((item): item is NonNullable<typeof item> => !!item);
  }, [samples]);

  const ternarySamplesByKey = useMemo(() => {
    const map: Record<string, TernaryChartSample[]> = {};
    if (!currentComputed || "error" in currentComputed) {
      return map;
    }

    for (const point of currentComputed.points) {
      map[point.key] = [];

      for (const sample of sampleComputed) {
        if (!sample.visible) {
          continue;
        }

        const hasAllSymbols = point.elements.every((symbol) => sample.symbolSet.has(symbol));
        if (!hasAllSymbols) {
          continue;
        }

        const sampleCoordinate = computePointCoordinates(
          point,
          sample.massBySymbol,
          sample.molesBySymbol,
        );

        map[point.key].push({
          id: sample.id,
          label: sample.name,
          sourceFile: sample.sourceFile,
          atPercent: sampleCoordinate.atPercent,
          wtPercent: sampleCoordinate.wtPercent,
          hasAtCoordinate: sampleCoordinate.hasAtCoordinate,
          hasWtCoordinate: sampleCoordinate.hasWtCoordinate,
          snapshotTime: sample.createdAt,
        });
      }
    }

    return map;
  }, [currentComputed, sampleComputed]);

  const combinationTotal =
    currentComputed && !("error" in currentComputed)
      ? combinationCount(parsed.symbols.length)
      : 0;

  const visibleSampleCount = samples.filter((sample) => sample.visible).length;

  const sourceFileColorMap = useMemo(() => {
    const uniqueEntries = new Map<string, string>();

    for (const sample of samples) {
      const label = sample.sourceFile.trim() || "Imported Sample";
      const key = normalizeSourceFileKey(label);

      if (!uniqueEntries.has(key)) {
        uniqueEntries.set(key, label);
      }
    }

    const keys = Array.from(uniqueEntries.keys()).sort((a, b) => {
      const labelA = uniqueEntries.get(a) ?? a;
      const labelB = uniqueEntries.get(b) ?? b;
      return labelA.localeCompare(labelB);
    });

    const map: Record<string, string> = {};
    keys.forEach((key, index) => {
      map[key] = colorByIndex(index);
    });

    return map;
  }, [samples]);

  const addRow = () => {
    setRows((previous) => [...previous, makeRow()]);
  };

  const removeRow = (id: string) => {
    setRows((previous) => previous.filter((item) => item.id !== id));
  };

  const updateRow = (id: string, patch: Partial<InputRow>) => {
    setRows((previous) =>
      previous.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  };

  const handleSaveCurrentAsSample = () => {
    if (!currentComputed || "error" in currentComputed || parsed.errors.length > 0) {
      setMessage("当前输入存在错误，未保存样本。");
      return;
    }

    const name = newSampleName.trim() || `样本 ${samples.length + 1}`;
    const sample: SavedSample = {
      id: `sample-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      name,
      sourceFile: "Manual Input",
      createdAt: new Date().toLocaleString("zh-CN", { hour12: false }),
      symbols: [...parsed.symbols],
      wtBySymbol: { ...parsed.wtBySymbol },
      visible: true,
    };

    setSamples((previous) => [sample, ...previous]);
    setNewSampleName("");
    setMessage(`已保存样本：${name}`);
  };

  const renameSample = (sampleId: string, nextName: string) => {
    const trimmed = nextName.trim();
    if (!trimmed) {
      return;
    }

    setSamples((previous) =>
      previous.map((item) => (item.id === sampleId ? { ...item, name: trimmed } : item)),
    );
  };

  const applyImportedSamples = (
    fileName: string,
    selectedSheet: string,
    importedSamples: TernaryImportedSample[],
  ) => {
    const timestamp = new Date().toLocaleString("zh-CN", { hour12: false });
    const createdSamples: SavedSample[] = importedSamples.map((sample, index) => {
      return {
        id: `import-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 7)}`,
        name: sample.name,
        sourceFile: sample.sourceFile,
        createdAt: timestamp,
        symbols: [...sample.symbols],
        wtBySymbol: { ...sample.wtBySymbol },
        visible: true,
      };
    });

    const previousImportedSet = new Set(importedSampleIds);
    setSamples((previous) => {
      const withoutPreviousImported = previous.filter((item) => !previousImportedSet.has(item.id));
      return [...createdSamples, ...withoutPreviousImported];
    });
    setImportedSampleIds(createdSamples.map((sample) => sample.id));

    if (createdSamples.length === 0) {
      setImportSummary(`文件 ${fileName} 的工作表 ${selectedSheet} 中没有可用样本。`);
      return;
    }

    setImportSummary(`已从 ${fileName} 的 ${selectedSheet} 导入 ${createdSamples.length} 个样本。`);
  };

  const parseAndImportWorkbook = (arrayBuffer: ArrayBuffer, fileName: string, sheetName?: string) => {
    const result = parseTernaryWorkbook(arrayBuffer, { sheetName });
    setAvailableImportSheets(result.availableSheets);
    setSelectedImportSheet(result.selectedSheet);
    setImportWarnings(result.warnings);
    setImportErrors(result.errors);

    if (result.errors.length > 0) {
      setImportSummary(`文件 ${fileName} 导入失败，请检查错误信息。`);
      return;
    }

    applyImportedSamples(fileName, result.selectedSheet, result.samples);
  };

  const handleWorkbookChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    try {
      const arrayBuffer = await file.arrayBuffer();
      setImportFileName(file.name);
      setImportWorkbookBuffer(arrayBuffer);
      parseAndImportWorkbook(arrayBuffer, file.name, "Retained");
    } catch (error) {
      setImportErrors([
        error instanceof Error ? error.message : "读取文件失败，请重试。",
      ]);
      setImportWarnings([]);
      setImportSummary("文件读取失败。");
      setAvailableImportSheets([]);
      setSelectedImportSheet("");
    }
  };

  const handleSheetChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextSheet = event.target.value;
    setSelectedImportSheet(nextSheet);

    if (!importWorkbookBuffer || !importFileName || !nextSheet) {
      return;
    }

    parseAndImportWorkbook(importWorkbookBuffer, importFileName, nextSheet);
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-6 bg-gray-100 px-4 py-6 md:px-6 lg:px-8">
      <header className="rounded-lg border border-neutral-300 bg-gray-50 p-6 shadow-sm">
        <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">配料与相图平台</p>
        <h1 className="mt-2 text-3xl font-semibold text-neutral-900 md:text-4xl">三元相图工作台</h1>
        <p className="mt-3 max-w-4xl text-sm text-neutral-700 md:text-base">
          以元素与 wt% 作为必填输入流程。结线与多相区均为可选模块。
          当前风格为柔和灰白背景，网格步长固定为 20%。
        </p>
      </header>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">从 XLSX 导入样本</h2>
        <p className="mt-1 text-sm text-neutral-700">
          兼容 EPMA 清洗筛选导出的工作簿。默认读取 Retained，可切换工作表重载样本。
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            onChange={handleWorkbookChange}
            className="block w-full max-w-[420px] rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900"
          />

          {availableImportSheets.length > 0 && (
            <label className="text-xs text-neutral-700">
              工作表
              <select
                value={selectedImportSheet}
                onChange={handleSheetChange}
                className="ml-2 rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-500"
              >
                {availableImportSheets.map((sheetName) => (
                  <option key={sheetName} value={sheetName}>
                    {sheetName}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {importFileName && (
          <p className="mt-2 text-xs text-neutral-600">当前文件：{importFileName}</p>
        )}

        {importSummary && (
          <p className="mt-2 rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs text-neutral-800">
            {importSummary}
          </p>
        )}

        {importErrors.length > 0 && (
          <div className="mt-2 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {importErrors.map((error) => (
              <p key={error}>- {error}</p>
            ))}
          </div>
        )}

        {importWarnings.length > 0 && (
          <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {importWarnings.map((warning) => (
              <p key={warning}>- {warning}</p>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-neutral-900">元素与 wt% 输入</h2>
          <div className="inline-flex rounded-lg border border-neutral-300 bg-neutral-50 p-1 text-xs">
            {(["at", "wt"] as TernaryNormalizationMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setNormalizationMode(mode)}
                className={`rounded-md px-2.5 py-1 transition ${
                  normalizationMode === mode
                    ? "bg-neutral-900 text-white"
                    : "text-neutral-700 hover:bg-neutral-200"
                }`}
              >
                {mode === "at" ? "at%" : "wt%"}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3">
          <label className="text-sm text-neutral-700">
            图题条件文本
            <input
              value={figureCondition}
              onChange={(event) => setFigureCondition(event.target.value)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
              placeholder="例如：10 GPa"
            />
          </label>
        </div>

        <div className="mt-3">
          <label className="text-sm text-neutral-700">
            局部放大窗口
            <div className="mt-2 grid grid-cols-3 gap-2">
              <label className="flex flex-col">
                <span className="text-xs text-neutral-600">A 轴最小值</span>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={aMin}
                  onChange={(event) => {
                    const val = Math.max(0, Math.min(99, parseInt(event.target.value) || 0));
                    setAMin(val);
                  }}
                  className="mt-1 rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                />
              </label>
              <label className="flex flex-col">
                <span className="text-xs text-neutral-600">B 轴最小值</span>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={bMin}
                  onChange={(event) => {
                    const val = Math.max(0, Math.min(99, parseInt(event.target.value) || 0));
                    setBMin(val);
                  }}
                  className="mt-1 rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                />
              </label>
              <label className="flex flex-col">
                <span className="text-xs text-neutral-600">C 轴最小值</span>
                <input
                  type="number"
                  min="0"
                  max="99"
                  value={cMin}
                  onChange={(event) => {
                    const val = Math.max(0, Math.min(99, parseInt(event.target.value) || 0));
                    setCMin(val);
                  }}
                  className="mt-1 rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  setAMin(0);
                  setBMin(0);
                  setCMin(0);
                }}
                className="rounded border border-neutral-300 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
              >
                全图 (0/0/0)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAMin(5);
                  setBMin(5);
                  setCMin(5);
                }}
                className="rounded border border-neutral-300 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
              >
                轻度放大 (5/5/5)
              </button>
              <button
                type="button"
                onClick={() => {
                  setAMin(15);
                  setBMin(15);
                  setCMin(15);
                }}
                className="rounded border border-neutral-300 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
              >
                中度放大 (15/15/15)
              </button>
            </div>
          </label>
          {aMin + bMin + cMin >= 100 && (
            <p className="mt-2 text-xs text-red-600">
              警告：窗口坐标之和 ({aMin + bMin + cMin}) 已达或超过 100，请调整。
            </p>
          )}
        </div>

        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs text-neutral-800 md:text-sm">
            <thead>
              <tr className="border-b border-neutral-300 text-neutral-800">
                <th className="px-2 py-2">元素</th>
                <th className="px-2 py-2">wt%</th>
                <th className="px-2 py-2">操作</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-b border-neutral-200">
                  <td className="px-2 py-2">
                    <select
                      value={row.symbol}
                      onChange={(event) => updateRow(row.id, { symbol: event.target.value })}
                      className="w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                    >
                      <option value="">选择元素</option>
                      {ELEMENT_LIST.map((element) => (
                        <option key={element.symbol} value={element.symbol}>
                          {element.symbol} - {element.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="px-2 py-2">
                    <input
                      value={row.wtInput}
                      onChange={(event) => updateRow(row.id, { wtInput: event.target.value })}
                      className="w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                      placeholder="例如：25"
                      inputMode="decimal"
                    />
                  </td>
                  <td className="px-2 py-2">
                    <button
                      type="button"
                      onClick={() => removeRow(row.id)}
                      disabled={rows.length <= 3}
                      className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={addRow}
            className="rounded-md border border-neutral-400 bg-gray-50 px-3 py-1.5 text-xs text-neutral-900 transition hover:bg-neutral-100"
          >
            新增一行
          </button>
          <input
            value={newSampleName}
            onChange={(event) => setNewSampleName(event.target.value)}
            className="min-w-[220px] flex-1 rounded-md border border-neutral-300 bg-gray-50 px-3 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            placeholder="可选：样本名称"
          />
          <button
            type="button"
            onClick={handleSaveCurrentAsSample}
            className="rounded-md border border-neutral-400 bg-gray-50 px-3 py-1.5 text-xs text-neutral-900 transition hover:bg-neutral-100"
          >
            保存样本
          </button>
        </div>

        {message && (
          <p className="mt-2 rounded-md border border-neutral-300 bg-neutral-50 px-3 py-2 text-xs text-neutral-800">
            {message}
          </p>
        )}

        {parsed.errors.length > 0 && (
          <div className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {parsed.errors.map((error) => (
              <p key={error}>- {error}</p>
            ))}
          </div>
        )}

        {parsed.warnings.length > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {parsed.warnings.map((warning) => (
              <p key={warning}>- {warning}</p>
            ))}
          </div>
        )}

        {currentComputed && "error" in currentComputed && (
          <p className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {currentComputed.error}
          </p>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">可选图层</h2>
        <p className="mt-1 text-sm text-neutral-700">
          结线与多相区均为可选项。若只绘制散点，可保持关闭。
        </p>

        <div className="mt-3 flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={enableTieLines}
              onChange={(event) => setEnableTieLines(event.target.checked)}
            />
            启用结线
          </label>

          <label className="inline-flex items-center gap-2 text-sm text-neutral-800">
            <input
              type="checkbox"
              checked={enableRegions}
              onChange={(event) => setEnableRegions(event.target.checked)}
            />
            启用多相区
          </label>
        </div>

        {enableTieLines && (
          <div className="mt-3 rounded-md border border-neutral-300 bg-neutral-50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-neutral-900">结线 JSON</h3>
              <button
                type="button"
                onClick={() => setTieLinesText(DEFAULT_TIE_LINES_TEXT)}
                className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
              >
                重置模板
              </button>
            </div>
            <textarea
              value={tieLinesText}
              onChange={(event) => setTieLinesText(event.target.value)}
              rows={9}
              className="w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 font-mono text-xs text-neutral-900 outline-none focus:border-neutral-500"
            />
          </div>
        )}

        {enableRegions && (
          <div className="mt-3 rounded-md border border-neutral-300 bg-neutral-50 p-3">
            <div className="mb-2 flex items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-neutral-900">多相区 JSON</h3>
              <button
                type="button"
                onClick={() => setRegionsText(DEFAULT_REGIONS_TEXT)}
                className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
              >
                重置模板
              </button>
            </div>
            <textarea
              value={regionsText}
              onChange={(event) => setRegionsText(event.target.value)}
              rows={11}
              className="w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 font-mono text-xs text-neutral-900 outline-none focus:border-neutral-500"
            />
          </div>
        )}

        {optionalLayerErrors.length > 0 && (
          <div className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {optionalLayerErrors.map((error) => (
              <p key={error}>- {error}</p>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-medium text-neutral-900">样本管理</h2>
          <button
            type="button"
            onClick={() => setSamples([])}
            disabled={samples.length === 0}
            className="rounded-md border border-neutral-400 bg-gray-50 px-3 py-1.5 text-xs text-neutral-900 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            清空全部
          </button>
        </div>

        <p className="mt-1 text-xs text-neutral-700">
          样本数：{samples.length}，可见：{visibleSampleCount}。
        </p>

        {samples.length === 0 ? (
          <p className="mt-3 text-sm text-neutral-700">暂无已保存样本。</p>
        ) : (
          <div className="mt-3 grid gap-2">
            {samples.map((sample) => (
              <div
                key={sample.id}
                className="rounded-lg border border-neutral-300 bg-neutral-50 p-3"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    value={sample.name}
                    onChange={(event) => renameSample(sample.id, event.target.value)}
                    className="min-w-[180px] flex-1 rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-500"
                  />
                  <label className="inline-flex items-center gap-1 text-xs text-neutral-800">
                    <input
                      type="checkbox"
                      checked={sample.visible}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setSamples((previous) =>
                          previous.map((item) =>
                            item.id === sample.id ? { ...item, visible: checked } : item,
                          ),
                        );
                      }}
                    />
                    可见
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setSamples((previous) => previous.filter((item) => item.id !== sample.id));
                    }}
                    className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-xs text-neutral-900 transition hover:bg-neutral-100"
                  >
                    删除
                  </button>
                </div>

                <p className="mt-2 text-[11px] text-neutral-700">保存时间：{sample.createdAt}</p>
                <p className="mt-1 text-[11px] text-neutral-700">
                  元素：{sample.symbols.join(", ")}；wt%：
                  {sample.symbols
                    .map((symbol) => `${symbol} ${formatNumber(sample.wtBySymbol[symbol] ?? 0, 4)}`)
                    .join(" / ")}
                </p>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">三元相图矩阵</h2>
        <p className="mt-1 text-sm text-neutral-700">
          N = {parsed.symbols.length}，C(N,3) = {combinationTotal}，模式 = {normalizationMode}。
          网格步长固定为 20%。
        </p>

        {currentComputed && !("error" in currentComputed) && currentComputed.points.length > 0 ? (
          <div className="mt-4 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
            {currentComputed.points.map((point) => (
              <TernaryChartCard
                key={point.key}
                point={point}
                normalizationMode={normalizationMode}
                samples={ternarySamplesByKey[point.key] ?? []}
                sourceFileColorMap={sourceFileColorMap}
                tieLines={activeTieLines}
                regions={activeRegions}
                conditionText={figureCondition.trim() || "10 GPa"}
                zoomWindow={{ aMin, bMin, cMin }}
              />
            ))}
          </div>
        ) : (
          <p className="mt-3 rounded-lg border border-neutral-300 bg-neutral-50 px-3 py-2 text-sm text-neutral-700">
            请先修复输入错误，再渲染三元相图。
          </p>
        )}
      </section>
    </main>
  );
}


