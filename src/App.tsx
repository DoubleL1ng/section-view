import { useCallback, useEffect, useMemo, useState } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import type { Config, Data, Layout } from "plotly.js";
import * as Plotly from "plotly.js-dist-min";
import ReverseBatchCalculator from "./components/ReverseBatchCalculator";
import {
  buildTernaryPoints,
  calculateGlobalComposition,
  combinationCount,
  formatNumber,
  generateTernaryCombinations,
} from "./lib/chemistry";
import { predictFormulaCandidatesDetailed } from "./lib/predictor";
import {
  addSectionViewSnapshot,
  formatSnapshotName,
  MAX_SNAPSHOT_COUNT,
  readSectionViewSnapshots,
  removeSectionViewSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
} from "./lib/snapshotStorage";
import type {
  FormulaPrediction,
  ReverseBatchSnapshotState,
  SectionViewAppSnapshotState,
  SectionViewSnapshot,
  TernaryNormalizationMode,
  TernaryPoint,
} from "./types/chemistry";

const INITIAL_SYMBOLS = ["Fe", "O", "Si"];
const INITIAL_MASS_MAP: Record<string, number> = {
  Fe: 58,
  O: 30,
  Si: 12,
};

const MAX_CHART_ELEMENTS = 4;
const PREDICTION_MAX_RESULTS = 10;
const PREDICTION_MIN_PROBABILITY = 60;

const NAV_ITEMS = [
  { id: "section-snapshot", label: "历史快照" },
  { id: "section-reverse", label: "逆向配料" },
  { id: "section-global", label: "全局组成" },
  { id: "section-predict", label: "化学式预测" },
  { id: "section-ternary", label: "三元相图" },
] as const;

const TERNARY_MARKER_COLORS = [
  "#34d399",
  "#60a5fa",
  "#f472b6",
  "#fbbf24",
  "#22d3ee",
  "#a78bfa",
  "#fb7185",
  "#4ade80",
  "#f97316",
  "#38bdf8",
  "#e879f9",
  "#facc15",
  "#2dd4bf",
  "#818cf8",
  "#ef4444",
  "#84cc16",
  "#f43f5e",
  "#06b6d4",
  "#c084fc",
  "#14b8a6",
  "#eab308",
  "#0ea5e9",
  "#d946ef",
  "#22c55e",
];

const TERNARY_MARKER_SYMBOLS = [
  0,
  1,
  2,
  3,
  4,
  5,
  6,
  7,
  8,
  9,
  10,
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  18,
  19,
  20,
  21,
  22,
  23,
];

interface CompositionPayload {
  selectedSymbols: string[];
  massBySymbol: Record<string, number>;
  analysisSymbols: string[];
  attachedSymbols: string[];
  attachedEnabled: boolean;
}

interface TernaryChartSample {
  id: string;
  label: string;
  source: "当前结果" | "历史快照";
  atPercent: [number, number, number];
  wtPercent: [number, number, number];
  hasAtCoordinate: boolean;
  hasWtCoordinate: boolean;
  snapshotTime: string;
}

const plotlyFactory =
  (createPlotlyComponent as unknown as { default?: unknown }).default ??
  createPlotlyComponent;
const plotlyRuntime =
  (Plotly as unknown as { default?: unknown }).default ?? Plotly;

if (typeof plotlyFactory !== "function") {
  throw new Error("Plotly factory 加载失败，无法创建图表组件。");
}

const Plot = (plotlyFactory as (plotly: unknown) => any)(plotlyRuntime);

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

function parseCustomFormulaText(rawText: string): string[] {
  return rawText
    .split(/[\n,，;；]+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function createSnapshotId(): string {
  return `snapshot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function formatSnapshotTime(isoText: string): string {
  const date = new Date(isoText);
  if (Number.isNaN(date.getTime())) {
    return isoText;
  }

  return date.toLocaleString("zh-CN", {
    hour12: false,
  });
}

function TernaryChartCard({
  point,
  normalizationMode,
  samples,
}: {
  point: TernaryPoint;
  normalizationMode: TernaryNormalizationMode;
  samples: TernaryChartSample[];
}) {
  const [aSymbol, bSymbol, cSymbol] = point.elements;
  const normalizationLabel = normalizationMode === "at" ? "at%" : "wt%";
  const emptyMetric = normalizationMode === "at" ? "局部总摩尔数" : "局部总质量";
  const chartTitle = `${aSymbol} - ${bSymbol} - ${cSymbol}`;

  const visibleSamples = samples.filter((sample) =>
    normalizationMode === "at" ? sample.hasAtCoordinate : sample.hasWtCoordinate,
  );

  const hasValidCoordinate = visibleSamples.length > 0;
  const hasSnapshotLegend = visibleSamples.some(
    (sample) => sample.source === "历史快照",
  );

  const chartMargin = hasSnapshotLegend
    ? { l: 24, r: 24, t: 20, b: 82 }
    : { l: 24, r: 24, t: 20, b: 34 };

  const ternaryDomain = hasSnapshotLegend
    ? { x: [0.03, 0.97], y: [0.16, 0.98] }
    : { x: [0.03, 0.97], y: [0.03, 0.98] };

  const data = visibleSamples.map((sample, index) => ({
    type: "scatterternary",
    mode: "markers",
    name: sample.source === "历史快照" ? sample.label : "当前结果",
    showlegend: sample.source === "历史快照",
    a: [normalizationMode === "at" ? sample.atPercent[0] : sample.wtPercent[0]],
    b: [normalizationMode === "at" ? sample.atPercent[1] : sample.wtPercent[1]],
    c: [normalizationMode === "at" ? sample.atPercent[2] : sample.wtPercent[2]],
    customdata: [[sample.label, sample.source, sample.snapshotTime]],
    marker: {
      size: sample.source === "当前结果" ? 16 : 13,
      color: TERNARY_MARKER_COLORS[index % TERNARY_MARKER_COLORS.length],
      symbol: TERNARY_MARKER_SYMBOLS[index % TERNARY_MARKER_SYMBOLS.length],
      opacity: 0.95,
      line: {
        width: 2,
        color: "#ecfeff",
      },
    },
    hovertemplate:
      `样本: %{customdata[0]}<br>来源: %{customdata[1]}<br>时间: %{customdata[2]}<br>${aSymbol}: %{a:.4f}% (${normalizationLabel})<br>${bSymbol}: %{b:.4f}% (${normalizationLabel})<br>${cSymbol}: %{c:.4f}% (${normalizationLabel})<extra></extra>`,
  })) as unknown as Data[];

  const layout: Partial<Layout> = {
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    margin: chartMargin,
    font: {
      color: "#d7fbf7",
      family: "Space Grotesk, IBM Plex Sans, sans-serif",
    },
    showlegend: hasSnapshotLegend,
    legend: {
      orientation: "h",
      bgcolor: "rgba(2, 14, 22, 0.88)",
      bordercolor: "rgba(148, 233, 255, 0.65)",
      borderwidth: 1,
      x: 0.5,
      y: -0.12,
      xanchor: "center",
      yanchor: "top",
      font: {
        size: 10,
        color: "#d7fbf7",
      },
    },
    ternary: {
      sum: 100,
      domain: ternaryDomain,
      bgcolor: "rgba(11, 28, 36, 0.65)",
      aaxis: {
        title: {
          text: aSymbol,
          font: {
            size: 13,
            color: "#d7fbf7",
          },
        },
        ticksuffix: "%",
        min: 0,
        linecolor: "rgba(115, 189, 201, 0.65)",
        gridcolor: "rgba(115, 189, 201, 0.25)",
      },
      baxis: {
        title: {
          text: bSymbol,
          font: {
            size: 13,
            color: "#d7fbf7",
          },
        },
        ticksuffix: "%",
        min: 0,
        linecolor: "rgba(115, 189, 201, 0.65)",
        gridcolor: "rgba(115, 189, 201, 0.25)",
      },
      caxis: {
        title: {
          text: cSymbol,
          font: {
            size: 13,
            color: "#d7fbf7",
          },
        },
        ticksuffix: "%",
        min: 0,
        linecolor: "rgba(115, 189, 201, 0.65)",
        gridcolor: "rgba(115, 189, 201, 0.25)",
      },
    },
  };

  const config: Partial<Config> = {
    responsive: true,
    displaylogo: false,
    displayModeBar: false,
  };

  return (
    <article className="rounded-2xl border border-cyan-400/30 bg-[#091722]/80 p-3 shadow-[0_0_28px_rgba(26,214,188,0.12)]">
      <h3 className="mb-2 text-center text-sm font-semibold tracking-wide text-cyan-50/95">
        {chartTitle}
      </h3>
      {hasValidCoordinate ? (
        <Plot
          data={data}
          layout={layout}
          config={config}
          useResizeHandler
          style={{ width: "100%", height: "420px" }}
        />
      ) : (
        <div className="flex h-[420px] items-center justify-center rounded-xl border border-dashed border-cyan-300/30 text-center text-sm text-cyan-100/70">
          该三元子系统{emptyMetric}为 0，无法生成有效坐标。
        </div>
      )}
      <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-cyan-100/90 md:text-sm">
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1 text-center">
          {aSymbol}
        </p>
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1 text-center">
          {bSymbol}
        </p>
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1 text-center">
          {cSymbol}
        </p>
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-cyan-100/75">
        <span>当前图点位数：{visibleSamples.length}</span>
        <span>图例名称为历史快照名，悬停可查看各点数值</span>
      </div>
    </article>
  );
}

function App() {
  const [selectedSymbols, setSelectedSymbols] =
    useState<string[]>(INITIAL_SYMBOLS);
  const [analysisSymbols, setAnalysisSymbols] =
    useState<string[]>(INITIAL_SYMBOLS);
  const [massBySymbol, setMassBySymbol] =
    useState<Record<string, number>>(INITIAL_MASS_MAP);
  const [attachedSymbols, setAttachedSymbols] = useState<string[]>([]);
  const [attachedEnabled, setAttachedEnabled] = useState(false);

  const [predictionResults, setPredictionResults] =
    useState<FormulaPrediction[]>([]);
  const [predictionMessage, setPredictionMessage] = useState("");
  const [customFormulaInput, setCustomFormulaInput] = useState("");
  const [customFormulaPool, setCustomFormulaPool] = useState<string[]>([]);
  const [customFormulaMessage, setCustomFormulaMessage] = useState("");
  const [savedSnapshots, setSavedSnapshots] = useState<SectionViewSnapshot[]>([]);
  const [snapshotNameInput, setSnapshotNameInput] = useState("");
  const [snapshotMessage, setSnapshotMessage] = useState("");
  const [latestReverseState, setLatestReverseState] =
    useState<ReverseBatchSnapshotState | null>(null);
  const [reverseRestoreState, setReverseRestoreState] =
    useState<ReverseBatchSnapshotState | null>(null);
  const [reverseRestoreToken, setReverseRestoreToken] = useState(0);
  const [ternaryNormalizationMode, setTernaryNormalizationMode] =
    useState<TernaryNormalizationMode>("at");
  const [showSnapshotTernaryPoints, setShowSnapshotTernaryPoints] = useState(true);

  useEffect(() => {
    setSavedSnapshots(readSectionViewSnapshots());
  }, []);

  const currentAppSnapshotState = useMemo<SectionViewAppSnapshotState>(
    () => ({
      selectedSymbols,
      massBySymbol,
      customFormulaPool,
      ternaryNormalizationMode,
    }),
    [customFormulaPool, massBySymbol, selectedSymbols, ternaryNormalizationMode],
  );

  const globalResult = useMemo(
    () => calculateGlobalComposition(selectedSymbols, massBySymbol),
    [selectedSymbols, massBySymbol],
  );

  const analysisGlobalResult = useMemo(
    () => calculateGlobalComposition(analysisSymbols, massBySymbol),
    [analysisSymbols, massBySymbol],
  );

  const ternaryCount = combinationCount(analysisSymbols.length);
  const chartDisabledByCount = analysisSymbols.length > MAX_CHART_ELEMENTS;

  const ternaryPoints = useMemo(() => {
    if (analysisSymbols.length < 3 || chartDisabledByCount) {
      return [];
    }

    const combinations = generateTernaryCombinations(analysisSymbols);
    return buildTernaryPoints(combinations, analysisGlobalResult);
  }, [analysisGlobalResult, analysisSymbols, chartDisabledByCount]);

  const ternarySamplesByKey = useMemo(() => {
    const map: Record<string, TernaryChartSample[]> = {};
    if (ternaryPoints.length === 0) {
      return map;
    }

    for (const point of ternaryPoints) {
      const [aSymbol, bSymbol, cSymbol] = point.elements;
      const localMasses: [number, number, number] = [
        massBySymbol[aSymbol] ?? 0,
        massBySymbol[bSymbol] ?? 0,
        massBySymbol[cSymbol] ?? 0,
      ];
      const localTotalMass = localMasses[0] + localMasses[1] + localMasses[2];

      map[point.key] = [
        {
          id: "current",
          label: "当前结果",
          source: "当前结果",
          atPercent: point.localAtPercent,
          wtPercent: normalizeTripletTo100(localMasses),
          hasAtCoordinate: point.localTotalMoles > 0,
          hasWtCoordinate: localTotalMass > 0,
          snapshotTime: "当前",
        },
      ];
    }

    if (!showSnapshotTernaryPoints || savedSnapshots.length === 0) {
      return map;
    }

    const templateCombinations = ternaryPoints.map((point) => point.elements);

    for (const snapshot of savedSnapshots) {
      const reverseState = snapshot.reverseState;
      const baseSymbols =
        reverseState.activeSymbols.length > 0
          ? reverseState.activeSymbols
          : snapshot.appState.selectedSymbols;

      const activeSnapshotSymbols = Array.from(
        new Set(baseSymbols.filter((symbol) => symbol.length > 0)),
      );
      const attachedSet =
        reverseState.attachedEnabled && reverseState.attachedSymbols.length > 0
          ? new Set(reverseState.attachedSymbols)
          : null;

      const snapshotAnalysisSymbols =
        attachedSet
          ? activeSnapshotSymbols.filter((symbol) => !attachedSet.has(symbol))
          : activeSnapshotSymbols;

      if (snapshotAnalysisSymbols.length < 3) {
        continue;
      }

      const snapshotSymbolSet = new Set(snapshotAnalysisSymbols);
      const snapshotMassBySymbol =
        Object.keys(reverseState.massBySymbol).length > 0
          ? reverseState.massBySymbol
          : snapshot.appState.massBySymbol;

      const snapshotGlobalResult = calculateGlobalComposition(
        snapshotAnalysisSymbols,
        snapshotMassBySymbol,
      );
      const snapshotPoints = buildTernaryPoints(templateCombinations, snapshotGlobalResult);

      for (const snapshotPoint of snapshotPoints) {
        if (!snapshotPoint.elements.every((symbol) => snapshotSymbolSet.has(symbol))) {
          continue;
        }

        const [aSymbol, bSymbol, cSymbol] = snapshotPoint.elements;
        const localMasses: [number, number, number] = [
          snapshotMassBySymbol[aSymbol] ?? 0,
          snapshotMassBySymbol[bSymbol] ?? 0,
          snapshotMassBySymbol[cSymbol] ?? 0,
        ];
        const localTotalMass = localMasses[0] + localMasses[1] + localMasses[2];

        const bucket = map[snapshotPoint.key];
        if (!bucket) {
          continue;
        }

        bucket.push({
          id: snapshot.id,
          label: snapshot.name,
          source: "历史快照",
          atPercent: snapshotPoint.localAtPercent,
          wtPercent: normalizeTripletTo100(localMasses),
          hasAtCoordinate: snapshotPoint.localTotalMoles > 0,
          hasWtCoordinate: localTotalMass > 0,
          snapshotTime: formatSnapshotTime(snapshot.createdAt),
        });
      }
    }

    return map;
  }, [massBySymbol, savedSnapshots, showSnapshotTernaryPoints, ternaryPoints]);

  const snapshotOverlayPointCount = useMemo(
    () =>
      Object.values(ternarySamplesByKey).reduce(
        (sum, samples) =>
          sum + samples.filter((sample) => sample.source === "历史快照").length,
        0,
      ),
    [ternarySamplesByKey],
  );

  const handleSolvedCompositionChange = useCallback(
    ({
      selectedSymbols: nextSymbols,
      massBySymbol: nextMassBySymbol,
      analysisSymbols: nextAnalysisSymbols,
      attachedSymbols: nextAttachedSymbols,
      attachedEnabled: nextAttachedEnabled,
    }: CompositionPayload) => {
      setSelectedSymbols(nextSymbols);
      setAnalysisSymbols(nextAnalysisSymbols);
      setMassBySymbol(nextMassBySymbol);
      setAttachedSymbols(nextAttachedSymbols);
      setAttachedEnabled(nextAttachedEnabled);
    },
    [],
  );

  const handleReverseStateChange = useCallback(
    (payload: ReverseBatchSnapshotState) => {
      setLatestReverseState(payload);
    },
    [],
  );

  const handleSaveSnapshot = useCallback(() => {
    if (!latestReverseState) {
      setSnapshotMessage("请先在逆向配料计算器中输入数据后再保存快照。");
      return;
    }

    const name = snapshotNameInput.trim() || formatSnapshotName();
    const snapshot: SectionViewSnapshot = {
      id: createSnapshotId(),
      name,
      version: SNAPSHOT_SCHEMA_VERSION,
      createdAt: new Date().toISOString(),
      appState: currentAppSnapshotState,
      reverseState: latestReverseState,
    };

    const nextSnapshots = addSectionViewSnapshot(snapshot);
    setSavedSnapshots(nextSnapshots);
    setSnapshotNameInput("");
    setSnapshotMessage(`已保存快照：${name}`);
  }, [currentAppSnapshotState, latestReverseState, snapshotNameInput]);

  const handleLoadSnapshot = useCallback((snapshot: SectionViewSnapshot) => {
    const nextSelectedSymbols =
      snapshot.appState.selectedSymbols.length > 0
        ? snapshot.appState.selectedSymbols
        : snapshot.reverseState.activeSymbols;

    const selectedSymbolSet = new Set(nextSelectedSymbols);
    const nextAttachedSymbols = snapshot.reverseState.attachedSymbols.filter((symbol) =>
      selectedSymbolSet.has(symbol),
    );
    const nextAttachedEnabled = snapshot.reverseState.attachedEnabled === true;
    const nextAnalysisSymbols =
      nextAttachedEnabled && nextAttachedSymbols.length > 0
        ? nextSelectedSymbols.filter((symbol) => !nextAttachedSymbols.includes(symbol))
        : nextSelectedSymbols;

    setSelectedSymbols(nextSelectedSymbols);
    setAnalysisSymbols(nextAnalysisSymbols);
    setMassBySymbol(snapshot.appState.massBySymbol);
    setAttachedEnabled(nextAttachedEnabled);
    setAttachedSymbols(nextAttachedSymbols);
    setCustomFormulaPool(snapshot.appState.customFormulaPool);
    setTernaryNormalizationMode(snapshot.appState.ternaryNormalizationMode);

    setPredictionResults([]);
    setPredictionMessage("");
    setCustomFormulaMessage("");

    setLatestReverseState(snapshot.reverseState);
    setReverseRestoreState(snapshot.reverseState);
    setReverseRestoreToken((previous) => previous + 1);

    setSnapshotMessage(`已恢复快照：${snapshot.name}`);
  }, []);

  const handleDeleteSnapshot = useCallback((snapshotId: string) => {
    const target = savedSnapshots.find((item) => item.id === snapshotId);
    const nextSnapshots = removeSectionViewSnapshot(snapshotId);
    setSavedSnapshots(nextSnapshots);
    setSnapshotMessage(
      target ? `已删除快照：${target.name}` : "已删除快照。",
    );
  }, [savedSnapshots]);

  const handlePredict = () => {
    if (analysisSymbols.length === 0 || analysisGlobalResult.totalMass <= 0) {
      setPredictionResults([]);
      setPredictionMessage(
        attachedEnabled && attachedSymbols.length > 0
          ? "参与预测元素为空，请取消部分附带元素或增加主约束元素。"
          : "请先在逆向配料计算器中完成元素体系输入。",
      );
      return;
    }

    const predictionBundle = predictFormulaCandidatesDetailed(
      analysisGlobalResult,
      analysisSymbols,
      {
        customFormulas: customFormulaPool,
        maxResults: PREDICTION_MAX_RESULTS,
        minProbability: PREDICTION_MIN_PROBABILITY,
      },
    );

    const { predictions, diagnostics } = predictionBundle;
    setPredictionResults(predictions);

    const customSummaryParts: string[] = [];
    if (customFormulaPool.length > 0) {
      customSummaryParts.push(
        `自定义候选有效 ${diagnostics.acceptedCustomFormulas.length} 条`,
      );

      if (diagnostics.skippedCustomFormulas.length > 0) {
        const previewReasons = diagnostics.skippedCustomFormulas
          .slice(0, 3)
          .map((item) => `${item.formula}（${item.reason}）`)
          .join("；");
        const extra = diagnostics.skippedCustomFormulas.length > 3 ? "；..." : "";
        customSummaryParts.push(
          `跳过 ${diagnostics.skippedCustomFormulas.length} 条：${previewReasons}${extra}`,
        );
      }
    }

    const customSummary =
      customSummaryParts.length > 0
        ? ` ${customSummaryParts.join("。")}。`
        : "";

    const attachedSummary =
      attachedEnabled && attachedSymbols.length > 0
        ? ` 已排除附带元素：${attachedSymbols.join(", ")}。`
        : "";

    if (predictions.length === 0) {
      setPredictionMessage(
        `当前没有满足“全覆盖且概率>${PREDICTION_MIN_PROBABILITY}%”的候选。${attachedSummary}${customSummary}`,
      );
      return;
    }

    setPredictionMessage(
      `已输出概率>${PREDICTION_MIN_PROBABILITY}%且覆盖全部参与预测元素的候选（最多 ${PREDICTION_MAX_RESULTS} 条）。${attachedSummary}${customSummary}`,
    );
  };

  const handleClearPrediction = useCallback(() => {
    setPredictionResults([]);
    setPredictionMessage("");
  }, []);

  const handleAddCustomFormulas = useCallback(() => {
    const parsedFormulas = parseCustomFormulaText(customFormulaInput);
    if (parsedFormulas.length === 0) {
      setCustomFormulaMessage("请输入至少一条化学式后再加入候选池。");
      return;
    }

    const existingSet = new Set(customFormulaPool);
    const additions = parsedFormulas.filter((formula) => !existingSet.has(formula));

    if (additions.length === 0) {
      setCustomFormulaMessage("输入的化学式已全部存在于候选池中。");
      return;
    }

    setCustomFormulaPool([...customFormulaPool, ...additions]);
    setCustomFormulaInput("");
    setCustomFormulaMessage(`已加入 ${additions.length} 条自定义候选。`);
  }, [customFormulaInput, customFormulaPool]);

  const handleClearCustomFormulas = useCallback(() => {
    setCustomFormulaPool([]);
    setCustomFormulaInput("");
    setCustomFormulaMessage("已清空自定义候选池。");
  }, []);

  const handleRemoveCustomFormula = useCallback((formula: string) => {
    setCustomFormulaPool((previous) => previous.filter((item) => item !== formula));
  }, []);

  const attachedSymbolSet = useMemo(
    () => new Set(attachedSymbols),
    [attachedSymbols],
  );

  const orderedGlobalRows = useMemo(() => {
    const primaryRows = globalResult.rows.filter(
      (row) => !attachedSymbolSet.has(row.symbol),
    );
    const attachedRows = globalResult.rows.filter((row) =>
      attachedSymbolSet.has(row.symbol),
    );

    return [...primaryRows, ...attachedRows];
  }, [attachedSymbolSet, globalResult.rows]);

  const jumpToSection = useCallback((sectionId: string) => {
    if (!sectionId) {
      return;
    }

    const target = document.getElementById(sectionId);
    if (!target) {
      return;
    }

    target.scrollIntoView({ behavior: "smooth", block: "start" });
  }, []);

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-6 px-4 py-6 md:px-6 lg:px-8">
      <header className="relative overflow-hidden rounded-3xl border border-cyan-300/20 bg-[#07111c]/95 p-6 shadow-[0_0_42px_rgba(17,191,163,0.15)]">
        <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-cyan-300/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-24 h-64 w-64 rounded-full bg-emerald-400/10 blur-3xl" />
        <div className="grid gap-5 xl:grid-cols-[1fr_380px]">
          <div>
            <p className="text-xs uppercase tracking-[0.35em] text-cyan-200/70">Section View</p>
            <h1 className="mt-3 text-3xl font-semibold text-cyan-50 md:text-4xl">
              Section-View
            </h1>
            <p className="mt-3 max-w-4xl text-sm text-cyan-100/80 md:text-base">
              输入入口统一到逆向配料计算器，同时保留全局组成计算结果、化学式预测与三元相图矩阵。
            </p>
          </div>

          <section
            id="section-snapshot"
            className="rounded-2xl border border-cyan-300/25 bg-[#04101a]/90 p-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm font-semibold text-cyan-50">历史快照</h2>
              <span className="text-[11px] text-cyan-100/70">最多 {MAX_SNAPSHOT_COUNT} 条</span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                value={snapshotNameInput}
                onChange={(event) => setSnapshotNameInput(event.target.value)}
                className="min-w-[180px] flex-1 rounded-lg border border-cyan-300/25 bg-[#04101a] px-3 py-2 text-xs text-cyan-50 outline-none transition focus:border-cyan-300/70"
                placeholder="可选：输入快照名称"
              />
              <button
                type="button"
                onClick={handleSaveSnapshot}
                className="rounded-md border border-cyan-300/45 bg-cyan-500/10 px-3 py-2 text-xs text-cyan-50 transition hover:bg-cyan-500/20"
              >
                保存
              </button>
            </div>

            {snapshotMessage && (
              <p className="mt-2 rounded-md border border-cyan-300/20 bg-[#03101a] px-2 py-1.5 text-[11px] text-cyan-100/80">
                {snapshotMessage}
              </p>
            )}

            {savedSnapshots.length === 0 ? (
              <p className="mt-2 text-xs text-cyan-100/70">暂无已保存快照。</p>
            ) : (
              <div className="mt-2 max-h-40 space-y-2 overflow-auto pr-1">
                {savedSnapshots.map((snapshot) => (
                  <div
                    key={snapshot.id}
                    className="rounded-lg border border-cyan-300/20 bg-[#03101a] px-2 py-1.5"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-xs font-semibold text-cyan-50">{snapshot.name}</p>
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => handleLoadSnapshot(snapshot)}
                          className="rounded border border-emerald-300/40 bg-emerald-900/20 px-2 py-0.5 text-[11px] text-emerald-100 transition hover:bg-emerald-900/30"
                        >
                          载入
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteSnapshot(snapshot.id)}
                          className="rounded border border-rose-300/40 bg-rose-900/20 px-2 py-0.5 text-[11px] text-rose-100 transition hover:bg-rose-900/30"
                        >
                          删除
                        </button>
                      </div>
                    </div>
                    <p className="mt-0.5 text-[11px] text-cyan-100/70">
                      {formatSnapshotTime(snapshot.createdAt)}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </header>

      <div className="flex gap-4">
        <aside className="hidden w-56 shrink-0 lg:block">
          <nav className="sticky top-6 rounded-2xl border border-cyan-300/20 bg-[#061520]/88 p-3">
            <h2 className="text-sm font-semibold text-cyan-50">目录导航</h2>
            <div className="mt-3 flex flex-col gap-2">
              {NAV_ITEMS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => jumpToSection(item.id)}
                  className="rounded-md border border-cyan-300/25 bg-[#04111a] px-3 py-2 text-left text-xs text-cyan-100/85 transition hover:border-cyan-300/55 hover:text-cyan-50"
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        </aside>

        <div className="min-w-0 flex-1 space-y-6">
          <div className="rounded-2xl border border-cyan-300/20 bg-[#061520]/88 p-3 lg:hidden">
            <label className="text-xs uppercase tracking-[0.2em] text-cyan-100/70">目录跳转</label>
            <select
              defaultValue=""
              onChange={(event) => {
                const sectionId = event.target.value;
                if (!sectionId) {
                  return;
                }

                jumpToSection(sectionId);
                event.currentTarget.value = "";
              }}
              className="mt-2 w-full rounded-md border border-cyan-300/25 bg-[#04111a] px-2 py-2 text-sm text-cyan-50 outline-none focus:border-cyan-300/70"
            >
              <option value="" disabled>
                选择要跳转的模块
              </option>
              {NAV_ITEMS.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.label}
                </option>
              ))}
            </select>
          </div>
          <div id="section-reverse" className="scroll-mt-4">
            <ReverseBatchCalculator
              initialSymbols={INITIAL_SYMBOLS}
              initialMassBySymbol={INITIAL_MASS_MAP}
              onSolvedCompositionChange={handleSolvedCompositionChange}
              onReverseStateChange={handleReverseStateChange}
              restoreReverseState={reverseRestoreState}
              restoreToken={reverseRestoreToken}
            />
          </div>

          <section
            id="section-global"
            className="scroll-mt-4 rounded-2xl border border-cyan-300/20 bg-[#061520]/88 p-4 md:p-5"
          >
            <h2 className="text-lg font-medium text-cyan-50">全局组成计算结果</h2>
            <p className="mt-1 text-xs text-cyan-100/75">
              数据来源：最近一次成功求解结果。首次进入页面时显示默认示例值。
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-xs text-cyan-100 md:text-sm">
                <thead>
                  <tr className="border-b border-cyan-300/20 text-cyan-200/90">
                    <th className="px-2 py-2">元素</th>
                    <th className="px-2 py-2">原子量</th>
                    <th className="px-2 py-2">质量 (g)</th>
                    <th className="px-2 py-2">wt%</th>
                    <th className="px-2 py-2">摩尔数 (mol)</th>
                    <th className="px-2 py-2">at%</th>
                    <th className="px-2 py-2">标记</th>
                  </tr>
                </thead>
                <tbody>
                  {orderedGlobalRows.length === 0 ? (
                    <tr>
                      <td className="px-2 py-3 text-cyan-100/70" colSpan={7}>
                        暂无组成数据，请先在逆向配料计算器中输入元素体系。
                      </td>
                    </tr>
                  ) : (
                    orderedGlobalRows.map((row) => {
                      const isAttached = attachedSymbolSet.has(row.symbol);

                      return (
                        <tr key={row.symbol} className="border-b border-cyan-300/10">
                          <td className="px-2 py-2 font-semibold text-cyan-50">
                            {row.symbol}{" "}
                            <span className="ml-1 text-xs text-cyan-200/60">{row.name}</span>
                          </td>
                          <td className="px-2 py-2">{formatNumber(row.atomicWeight)}</td>
                          <td className="px-2 py-2">{formatNumber(row.mass)}</td>
                          <td className="px-2 py-2">{formatNumber(row.wtPercent)}</td>
                          <td className="px-2 py-2">{formatNumber(row.moles)}</td>
                          <td className="px-2 py-2">{formatNumber(row.atPercent)}</td>
                          <td className="px-2 py-2">
                            {isAttached ? (
                              <span className="rounded border border-emerald-300/40 bg-emerald-900/25 px-2 py-0.5 text-[11px] text-emerald-100">
                                附带元素
                              </span>
                            ) : (
                              <span className="text-cyan-100/55">主要元素</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </section>

          <section
            id="section-predict"
            className="scroll-mt-4 rounded-2xl border border-cyan-300/20 bg-[#061520]/88 p-4 md:p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-medium text-cyan-50">根据计算结果预测化学式</h2>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handlePredict}
                  className="rounded-md border border-cyan-300/45 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-50 transition hover:bg-cyan-500/20"
                >
                  根据当前结果预测
                </button>
                <button
                  type="button"
                  onClick={handleClearPrediction}
                  disabled={predictionResults.length === 0 && predictionMessage.length === 0}
                  className="rounded-md border border-amber-300/45 bg-amber-900/20 px-3 py-1.5 text-xs text-amber-100 transition hover:bg-amber-900/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  清空
                </button>
              </div>
            </div>

            <p className="mt-2 text-xs text-cyan-100/75">
              数据来源：最近一次成功求解结果。首次进入页面时显示默认示例值。<br />
              规则：候选需覆盖全部参与预测元素，且仅展示概率大于 {PREDICTION_MIN_PROBABILITY}% 的结果，最多 {PREDICTION_MAX_RESULTS} 条。当前参与预测元素数：{analysisSymbols.length}。
            </p>

            {attachedEnabled && attachedSymbols.length > 0 && (
              <p className="mt-2 rounded-md border border-emerald-300/35 bg-emerald-900/20 px-3 py-2 text-xs text-emerald-100/90">
                预测已排除附带元素：{attachedSymbols.join(", ")}。
              </p>
            )}

            <div className="mt-3 rounded-xl border border-cyan-300/20 bg-[#03101a] p-3">
              <label className="text-xs uppercase tracking-[0.18em] text-cyan-100/70">
                输入可能出现的化学式（逗号或换行分隔）
              </label>
              <textarea
                value={customFormulaInput}
                onChange={(event) => setCustomFormulaInput(event.target.value)}
                rows={3}
                className="mt-2 w-full rounded-lg border border-cyan-300/25 bg-[#020b13] px-3 py-2 text-sm text-cyan-50 outline-none focus:border-cyan-300/70"
                placeholder="例如: Fe2O3, SiO2 或换行输入"
              />

              <div className="mt-2 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleAddCustomFormulas}
                  className="rounded-md border border-cyan-300/45 bg-cyan-500/10 px-3 py-1.5 text-xs text-cyan-50 transition hover:bg-cyan-500/20"
                >
                  加入候选池
                </button>
                <button
                  type="button"
                  onClick={handleClearCustomFormulas}
                  disabled={customFormulaPool.length === 0 && customFormulaInput.length === 0}
                  className="rounded-md border border-amber-300/45 bg-amber-900/20 px-3 py-1.5 text-xs text-amber-100 transition hover:bg-amber-900/30 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  清空候选池
                </button>
              </div>

              {customFormulaMessage && (
                <p className="mt-2 rounded-md border border-cyan-300/20 bg-[#021018] px-2 py-1.5 text-xs text-cyan-100/80">
                  {customFormulaMessage}
                </p>
              )}

              {customFormulaPool.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {customFormulaPool.map((formula) => (
                    <button
                      key={formula}
                      type="button"
                      onClick={() => handleRemoveCustomFormula(formula)}
                      className="rounded-full border border-cyan-300/35 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-50 transition hover:border-cyan-200/70"
                      title="点击移除"
                    >
                      {formula} ×
                    </button>
                  ))}
                </div>
              )}
            </div>

            {predictionMessage && (
              <p className="mt-3 rounded-md border border-cyan-300/25 bg-[#03101a] px-3 py-2 text-xs text-cyan-100/85">
                {predictionMessage}
              </p>
            )}

            {predictionResults.length > 0 && (
              <div className="mt-3 grid gap-2">
                {predictionResults.map((prediction, index) => (
                  <div
                    key={`${prediction.expression}-${index}`}
                    className="rounded-lg border border-cyan-300/20 bg-[#03101a] px-3 py-2"
                  >
                    <p className="text-sm font-semibold text-cyan-50">{prediction.expression}</p>
                    <p className="mt-1 text-xs text-cyan-100/80">
                      概率 {formatNumber(prediction.score, 2)}% / 覆盖 {formatNumber(prediction.coverage, 2)}%
                    </p>
                    <p className="mt-1 text-xs text-cyan-100/70">
                      类型：{prediction.mode === "single" ? "单化学式" : "组合预测"} ·
                      类别：{prediction.categories.join(" / ")}
                    </p>
                    <p className="mt-1 text-xs text-cyan-100/70">{prediction.note}</p>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section
            id="section-ternary"
            className="scroll-mt-4 rounded-2xl border border-cyan-300/20 bg-[#071520]/90 p-4 md:p-5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-medium text-cyan-50">三元相图矩阵</h2>
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-lg border border-cyan-300/30 bg-[#041019] p-1 text-xs">
                  {(["at", "wt"] as TernaryNormalizationMode[]).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setTernaryNormalizationMode(mode)}
                      className={`rounded-md px-2.5 py-1 transition ${
                        ternaryNormalizationMode === mode
                          ? "bg-cyan-500/20 text-cyan-50"
                          : "text-cyan-100/70 hover:text-cyan-50"
                      }`}
                    >
                      {mode === "at" ? "at% 归一化" : "wt% 归一化"}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => setShowSnapshotTernaryPoints((previous) => !previous)}
                  className={`rounded-md border px-3 py-1.5 text-xs transition ${
                    showSnapshotTernaryPoints
                      ? "border-emerald-300/45 bg-emerald-900/20 text-emerald-100"
                      : "border-cyan-300/30 bg-[#04111a] text-cyan-100/80 hover:border-cyan-300/60"
                  }`}
                >
                  {showSnapshotTernaryPoints ? "隐藏历史快照点" : "叠加历史快照点"}
                </button>
              </div>
            </div>
            <p className="mt-1 text-sm text-cyan-100/75">
              数据来源：最近一次成功求解结果。首次进入页面时显示默认示例值。<br />
              当前参与绘图元素数 N = {analysisSymbols.length}，理论三元组合数 C(N,3) = {ternaryCount}，当前显示 {ternaryNormalizationMode}% 归一化结果
            </p>
            <p className="mt-2 text-xs text-cyan-100/80">
              当前图默认包含“当前结果”点；{showSnapshotTernaryPoints
                ? `已叠加 ${snapshotOverlayPointCount} 个历史快照点。`
                : "历史快照点已隐藏。"} 鼠标悬停点位可查看详细数值。
            </p>

            {attachedEnabled && attachedSymbols.length > 0 && (
              <p className="mt-2 rounded-md border border-emerald-300/35 bg-emerald-900/20 px-3 py-2 text-sm text-emerald-100/90">
                三元相图已排除附带元素：{attachedSymbols.join(", ")}。
              </p>
            )}

            {analysisSymbols.length < 3 && (
              <p className="mt-3 rounded-lg border border-cyan-300/20 bg-[#041019] px-3 py-2 text-sm text-cyan-100/80">
                至少选择 3 个元素后才会生成三元相图。
              </p>
            )}

            {analysisSymbols.length > MAX_CHART_ELEMENTS && (
              <p className="mt-3 rounded-lg border border-amber-300/30 bg-amber-900/20 px-3 py-2 text-sm text-amber-100">
                当前参与绘图元素数为 {analysisSymbols.length}，大于 {MAX_CHART_ELEMENTS}。根据当前规则不生成图表，请减少元素数量后再查看三元相图。
              </p>
            )}

            {analysisSymbols.length >= 3 && !chartDisabledByCount && (
              <div className="mt-4 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
                {ternaryPoints.map((point) => (
                  <TernaryChartCard
                    key={point.key}
                    point={point}
                    normalizationMode={ternaryNormalizationMode}
                    samples={ternarySamplesByKey[point.key] ?? []}
                  />
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}

export default App;

