import { useMemo, useState } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import type { Config, Data, Layout } from "plotly.js";
import * as Plotly from "plotly.js-dist-min";
import { ELEMENT_LIST, ELEMENTS } from "./data/elements";
import {
  MAX_TERNARY_COMBINATIONS,
  buildMassMapFromBreakdown,
  buildTernaryPoints,
  calculateGlobalComposition,
  combinationCount,
  formatNumber,
  generateTernaryCombinations,
  splitCompoundMass,
} from "./lib/chemistry";
import type { FormulaBreakdown, TernaryPoint } from "./types/chemistry";

const INITIAL_SYMBOLS = ["Fe", "O", "Si"];
const INITIAL_MASS_MAP: Record<string, number> = {
  Fe: 58,
  O: 30,
  Si: 12,
};

const Plot = createPlotlyComponent(Plotly);

function sortSymbolsByAtomicNumber(symbols: string[]): string[] {
  return [...symbols].sort(
    (left, right) => ELEMENTS[left].atomicNumber - ELEMENTS[right].atomicNumber,
  );
}

function TernaryChartCard({ point }: { point: TernaryPoint }) {
  const [aSymbol, bSymbol, cSymbol] = point.elements;
  const [aPercent, bPercent, cPercent] = point.localAtPercent;

  const data = [
    {
      type: "scatterternary",
      mode: "markers",
      a: [aPercent],
      b: [bPercent],
      c: [cPercent],
      marker: {
        size: 15,
        color: "#3be0c4",
        line: {
          width: 2,
          color: "#ecfeff",
        },
      },
      hovertemplate:
        `${aSymbol}: %{a:.4f}%<br>${bSymbol}: %{b:.4f}%<br>${cSymbol}: %{c:.4f}%<extra></extra>`,
    },
  ] as unknown as Data[];

  const layout: Partial<Layout> = {
    paper_bgcolor: "rgba(0,0,0,0)",
    plot_bgcolor: "rgba(0,0,0,0)",
    margin: { l: 28, r: 28, t: 40, b: 20 },
    title: {
      text: `${aSymbol} - ${bSymbol} - ${cSymbol}`,
      font: {
        size: 14,
      },
    },
    font: {
      color: "#d7fbf7",
      family: "Space Grotesk, IBM Plex Sans, sans-serif",
    },
    showlegend: false,
    ternary: {
      sum: 100,
      bgcolor: "rgba(11, 28, 36, 0.65)",
      aaxis: {
        title: { text: aSymbol },
        ticksuffix: "%",
        min: 0,
        linecolor: "rgba(115, 189, 201, 0.65)",
        gridcolor: "rgba(115, 189, 201, 0.25)",
      },
      baxis: {
        title: { text: bSymbol },
        ticksuffix: "%",
        min: 0,
        linecolor: "rgba(115, 189, 201, 0.65)",
        gridcolor: "rgba(115, 189, 201, 0.25)",
      },
      caxis: {
        title: { text: cSymbol },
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
      {point.localTotalMoles > 0 ? (
        <Plot
          data={data}
          layout={layout}
          config={config}
          useResizeHandler
          style={{ width: "100%", height: "340px" }}
        />
      ) : (
        <div className="flex h-[340px] items-center justify-center rounded-xl border border-dashed border-cyan-300/30 text-center text-sm text-cyan-100/70">
          该三元子系统局部总摩尔数为 0，无法生成有效坐标。
        </div>
      )}
      <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-cyan-100/90 md:text-sm">
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1">
          {aSymbol}: {formatNumber(aPercent)}%
        </p>
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1">
          {bSymbol}: {formatNumber(bPercent)}%
        </p>
        <p className="rounded border border-cyan-400/25 bg-cyan-950/50 px-2 py-1">
          {cSymbol}: {formatNumber(cPercent)}%
        </p>
      </div>
    </article>
  );
}

function App() {
  const [selectedSymbols, setSelectedSymbols] =
    useState<string[]>(INITIAL_SYMBOLS);
  const [massBySymbol, setMassBySymbol] =
    useState<Record<string, number>>(INITIAL_MASS_MAP);
  const [searchKeyword, setSearchKeyword] = useState("");

  const [formulaInput, setFormulaInput] = useState("Fe2O3");
  const [compoundMassInput, setCompoundMassInput] = useState("100");
  const [formulaError, setFormulaError] = useState<string>("");
  const [formulaBreakdown, setFormulaBreakdown] =
    useState<FormulaBreakdown | null>(null);

  const selectedSet = useMemo(() => new Set(selectedSymbols), [selectedSymbols]);

  const filteredElements = useMemo(() => {
    const query = searchKeyword.trim().toLowerCase();
    if (!query) {
      return ELEMENT_LIST;
    }

    return ELEMENT_LIST.filter((element) => {
      const symbolMatch = element.symbol.toLowerCase().includes(query);
      const nameMatch = element.name.toLowerCase().includes(query);
      return symbolMatch || nameMatch;
    });
  }, [searchKeyword]);

  const globalResult = useMemo(
    () => calculateGlobalComposition(selectedSymbols, massBySymbol),
    [selectedSymbols, massBySymbol],
  );

  const ternaryCount = combinationCount(selectedSymbols.length);
  const isTernaryOverLimit = ternaryCount > MAX_TERNARY_COMBINATIONS;

  const ternaryPoints = useMemo(() => {
    if (selectedSymbols.length < 3 || isTernaryOverLimit) {
      return [];
    }

    const combinations = generateTernaryCombinations(selectedSymbols);
    return buildTernaryPoints(combinations, globalResult);
  }, [globalResult, isTernaryOverLimit, selectedSymbols]);

  const toggleElement = (symbol: string) => {
    setSelectedSymbols((previous) => {
      const next = new Set(previous);
      if (next.has(symbol)) {
        next.delete(symbol);
      } else {
        next.add(symbol);
      }
      return sortSymbolsByAtomicNumber(Array.from(next));
    });

    setMassBySymbol((previous) => ({
      ...previous,
      [symbol]: previous[symbol] ?? 0,
    }));
  };

  const handleMassInput = (symbol: string, rawValue: string) => {
    const parsed = Number.parseFloat(rawValue);
    setMassBySymbol((previous) => ({
      ...previous,
      [symbol]: Number.isFinite(parsed) && parsed >= 0 ? parsed : 0,
    }));
  };

  const handleFormulaSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    try {
      const parsedMass = Number.parseFloat(compoundMassInput);
      const breakdown = splitCompoundMass(formulaInput, parsedMass);
      const nextMassMap = buildMassMapFromBreakdown(breakdown);
      const nextSymbols = sortSymbolsByAtomicNumber(
        Object.keys(nextMassMap),
      );

      setSelectedSymbols(nextSymbols);
      setMassBySymbol(nextMassMap);
      setFormulaBreakdown(breakdown);
      setFormulaError("");
    } catch (error) {
      const message =
        error instanceof Error ? error.message : "化学式解析失败，请检查输入。";
      setFormulaError(message);
      setFormulaBreakdown(null);
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-6 px-4 py-6 md:px-6 lg:px-8">
      <header className="relative overflow-hidden rounded-3xl border border-cyan-300/20 bg-[#07111c]/95 p-6 shadow-[0_0_42px_rgba(17,191,163,0.15)]">
        <div className="pointer-events-none absolute -right-20 -top-20 h-64 w-64 rounded-full bg-cyan-300/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-28 left-24 h-64 w-64 rounded-full bg-emerald-400/10 blur-3xl" />
        <p className="text-xs uppercase tracking-[0.35em] text-cyan-200/70">Section View</p>
        <h1 className="mt-3 text-3xl font-semibold text-cyan-50 md:text-4xl">
          地质化学元素配比与三元相图矩阵
        </h1>
        <p className="mt-3 max-w-4xl text-sm text-cyan-100/80 md:text-base">
          支持 118 元素数据库、实时质量-摩尔联动计算，以及基于局部归一化 at% 的自动三元相图生成。
        </p>
      </header>

      <section className="grid gap-6 xl:grid-cols-[1.1fr_1fr]">
        <article className="space-y-4 rounded-2xl border border-cyan-400/20 bg-[#071723]/85 p-4 md:p-5">
          <h2 className="text-lg font-medium text-cyan-50">元素体系输入</h2>
          <div className="rounded-xl border border-cyan-300/20 bg-[#081a27]/80 p-3">
            <label className="text-xs uppercase tracking-[0.2em] text-cyan-100/70">
              搜索元素（符号或名称）
            </label>
            <input
              value={searchKeyword}
              onChange={(event) => setSearchKeyword(event.target.value)}
              className="mt-2 w-full rounded-lg border border-cyan-300/25 bg-[#04101a] px-3 py-2 text-sm text-cyan-50 outline-none transition focus:border-cyan-300/70"
              placeholder="例如 Fe, Oxygen, Si"
            />
            <div className="mt-3 flex flex-wrap gap-2">
              {selectedSymbols.length === 0 ? (
                <span className="rounded bg-cyan-950/70 px-2 py-1 text-xs text-cyan-200/70">
                  当前未选元素
                </span>
              ) : (
                selectedSymbols.map((symbol) => (
                  <button
                    key={symbol}
                    type="button"
                    onClick={() => toggleElement(symbol)}
                    className="rounded-full border border-cyan-300/35 bg-cyan-500/10 px-3 py-1 text-xs text-cyan-50 transition hover:border-cyan-200/70"
                  >
                    {symbol} ×
                  </button>
                ))
              )}
            </div>
          </div>

          <div className="max-h-[280px] overflow-auto rounded-xl border border-cyan-300/20 bg-[#05111b]/85 p-3">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {filteredElements.map((element) => {
                const checked = selectedSet.has(element.symbol);
                return (
                  <label
                    key={element.symbol}
                    className="flex cursor-pointer items-center gap-2 rounded-lg border border-cyan-300/15 bg-cyan-950/30 px-2 py-2 text-sm text-cyan-50 hover:border-cyan-300/40"
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleElement(element.symbol)}
                      className="h-4 w-4 accent-cyan-400"
                    />
                    <span className="font-semibold">{element.symbol}</span>
                    <span className="truncate text-xs text-cyan-100/70">{element.name}</span>
                  </label>
                );
              })}
            </div>
          </div>

          <div className="rounded-xl border border-cyan-300/20 bg-[#081723]/75 p-3">
            <p className="text-sm font-medium text-cyan-50">元素质量输入（g）</p>
            {selectedSymbols.length === 0 ? (
              <p className="mt-2 text-sm text-cyan-100/70">请先在上方选择元素。</p>
            ) : (
              <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {selectedSymbols.map((symbol) => (
                  <label
                    key={symbol}
                    className="rounded-lg border border-cyan-300/20 bg-[#030c14] p-2"
                  >
                    <div className="flex items-baseline justify-between text-xs text-cyan-100/70">
                      <span className="font-semibold text-cyan-50">{symbol}</span>
                      <span>{formatNumber(ELEMENTS[symbol].atomicWeight)} u</span>
                    </div>
                    <input
                      type="number"
                      min="0"
                      step="0.0001"
                      value={massBySymbol[symbol] ?? 0}
                      onChange={(event) => handleMassInput(symbol, event.target.value)}
                      className="mt-1 w-full rounded-md border border-cyan-300/25 bg-[#071522] px-2 py-1.5 text-sm text-cyan-50 outline-none focus:border-cyan-300/70"
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </article>

        <article className="space-y-4 rounded-2xl border border-cyan-400/20 bg-[#08141f]/88 p-4 md:p-5">
          <h2 className="text-lg font-medium text-cyan-50">化学式识别与自动拆分</h2>
          <form onSubmit={handleFormulaSubmit} className="space-y-3 rounded-xl border border-cyan-300/25 bg-[#04121d]/90 p-3">
            <div>
              <label className="text-xs uppercase tracking-[0.2em] text-cyan-100/70">
                化学式（基础语法）
              </label>
              <input
                value={formulaInput}
                onChange={(event) => setFormulaInput(event.target.value)}
                className="mt-2 w-full rounded-lg border border-cyan-300/25 bg-[#020b13] px-3 py-2 text-sm text-cyan-50 outline-none focus:border-cyan-300/70"
                placeholder="例如 Fe2O3"
              />
            </div>
            <div>
              <label className="text-xs uppercase tracking-[0.2em] text-cyan-100/70">
                化合物总质量（g）
              </label>
              <input
                type="number"
                min="0"
                step="0.0001"
                value={compoundMassInput}
                onChange={(event) => setCompoundMassInput(event.target.value)}
                className="mt-2 w-full rounded-lg border border-cyan-300/25 bg-[#020b13] px-3 py-2 text-sm text-cyan-50 outline-none focus:border-cyan-300/70"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-lg border border-cyan-300/45 bg-cyan-500/10 px-3 py-2 text-sm font-medium text-cyan-50 transition hover:bg-cyan-500/20"
            >
              拆分并覆盖当前体系
            </button>
            {formulaError && (
              <p className="rounded-md border border-rose-300/40 bg-rose-900/20 px-3 py-2 text-sm text-rose-200">
                {formulaError}
              </p>
            )}
          </form>

          {formulaBreakdown && (
            <div className="rounded-xl border border-cyan-300/20 bg-[#051624]/85 p-3">
              <p className="text-sm text-cyan-50">
                <span className="font-semibold">{formulaBreakdown.composition.formula}</span> 摩尔质量：
                <span className="ml-1 font-mono">{formatNumber(formulaBreakdown.composition.molarMass)} g/mol</span>
              </p>
              <p className="mt-1 text-xs text-cyan-100/70">
                化合物摩尔数：{formatNumber(formulaBreakdown.compoundMoles)} mol
              </p>
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-xs text-cyan-100 md:text-sm">
                  <thead>
                    <tr className="text-cyan-200/90">
                      <th className="px-2 py-1">元素</th>
                      <th className="px-2 py-1">计量数</th>
                      <th className="px-2 py-1">质量 g</th>
                      <th className="px-2 py-1">摩尔数 mol</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formulaBreakdown.rows.map((row) => (
                      <tr key={row.symbol} className="border-t border-cyan-300/10">
                        <td className="px-2 py-1">{row.symbol}</td>
                        <td className="px-2 py-1">{row.count}</td>
                        <td className="px-2 py-1">{formatNumber(row.mass)}</td>
                        <td className="px-2 py-1">{formatNumber(row.moles)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl border border-cyan-300/20 bg-[#03111b] p-3">
              <p className="text-xs uppercase tracking-[0.2em] text-cyan-100/60">总质量</p>
              <p className="mt-2 text-2xl font-semibold text-cyan-50">{formatNumber(globalResult.totalMass)} g</p>
            </div>
            <div className="rounded-xl border border-cyan-300/20 bg-[#03111b] p-3">
              <p className="text-xs uppercase tracking-[0.2em] text-cyan-100/60">总摩尔数</p>
              <p className="mt-2 text-2xl font-semibold text-cyan-50">{formatNumber(globalResult.totalMoles)} mol</p>
            </div>
          </div>
        </article>
      </section>

      <section className="rounded-2xl border border-cyan-300/20 bg-[#061520]/88 p-4 md:p-5">
        <h2 className="text-lg font-medium text-cyan-50">全局组成计算结果</h2>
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
              </tr>
            </thead>
            <tbody>
              {globalResult.rows.map((row) => (
                <tr key={row.symbol} className="border-b border-cyan-300/10">
                  <td className="px-2 py-2 font-semibold text-cyan-50">
                    {row.symbol} <span className="ml-1 text-xs text-cyan-200/60">{row.name}</span>
                  </td>
                  <td className="px-2 py-2">{formatNumber(row.atomicWeight)}</td>
                  <td className="px-2 py-2">{formatNumber(row.mass)}</td>
                  <td className="px-2 py-2">{formatNumber(row.wtPercent)}</td>
                  <td className="px-2 py-2">{formatNumber(row.moles)}</td>
                  <td className="px-2 py-2">{formatNumber(row.atPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="rounded-2xl border border-cyan-300/20 bg-[#071520]/90 p-4 md:p-5">
        <h2 className="text-lg font-medium text-cyan-50">三元相图矩阵（局部 at% 归一化）</h2>
        <p className="mt-1 text-sm text-cyan-100/75">
          当前元素数 N = {selectedSymbols.length}，理论三元组合数 C(N,3) = {ternaryCount}
        </p>

        {selectedSymbols.length < 3 && (
          <p className="mt-3 rounded-lg border border-cyan-300/20 bg-[#041019] px-3 py-2 text-sm text-cyan-100/80">
            至少选择 3 个元素后才会生成三元相图。
          </p>
        )}

        {selectedSymbols.length >= 3 && isTernaryOverLimit && (
          <p className="mt-3 rounded-lg border border-amber-300/30 bg-amber-900/20 px-3 py-2 text-sm text-amber-100">
            组合数 {ternaryCount} 超过阈值 {MAX_TERNARY_COMBINATIONS}，为保证前端性能，已停止计算并请减少元素数量。
          </p>
        )}

        {selectedSymbols.length >= 3 && !isTernaryOverLimit && (
          <div className="mt-4 grid gap-4 xl:grid-cols-2 2xl:grid-cols-3">
            {ternaryPoints.map((point) => (
              <TernaryChartCard key={point.key} point={point} />
            ))}
          </div>
        )}
      </section>
    </main>
  );
}

export default App;


