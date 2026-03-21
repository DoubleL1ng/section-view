import { useMemo, useRef } from "react";
import createPlotlyComponent from "react-plotly.js/factory";
import type { Config, Data, Layout } from "plotly.js";
import * as Plotly from "plotly.js-dist-min";
import type { TernaryNormalizationMode, TernaryPoint } from "../types/chemistry";

export interface TernaryChartSample {
  id: string;
  label: string;
  source: "current" | "history";
  atPercent: [number, number, number];
  wtPercent: [number, number, number];
  hasAtCoordinate: boolean;
  hasWtCoordinate: boolean;
  snapshotTime: string;
}

export interface TernaryCoordinate {
  a: number;
  b: number;
  c: number;
}

export interface TernaryTieLine {
  id: string;
  label: string;
  group: string;
  start: TernaryCoordinate;
  end: TernaryCoordinate;
  dash?: "solid" | "dash" | "dot";
  width?: number;
  color?: string;
}

export interface TernaryRegion {
  id: string;
  label: string;
  group: string;
  vertices: TernaryCoordinate[];
  fillColor?: string;
  opacity?: number;
  borderColor?: string;
}

export interface TernaryZoomWindow {
  aMin: number;
  bMin: number;
  cMin: number;
}

const plotlyFactory =
  (createPlotlyComponent as unknown as { default?: unknown }).default ??
  createPlotlyComponent;
const plotlyRuntime =
  (Plotly as unknown as { default?: unknown }).default ?? Plotly;

if (typeof plotlyFactory !== "function") {
  throw new Error("Plotly factory failed.");
}

const Plot = (plotlyFactory as (plotly: unknown) => any)(plotlyRuntime);

interface TernaryChartCardProps {
  point: TernaryPoint;
  normalizationMode: TernaryNormalizationMode;
  samples: TernaryChartSample[];
  tieLines?: TernaryTieLine[];
  regions?: TernaryRegion[];
  conditionText?: string;
  zoomWindow?: TernaryZoomWindow;
}

function buildExportFileName(chartTitle: string, format: "png" | "svg"): string {
  const safeTitle = chartTitle.replace(/\s+/g, "-").replace(/[^a-zA-Z0-9\-]/g, "");
  return `${safeTitle || "ternary"}-${Date.now()}.${format}`;
}

export default function TernaryChartCard({
  point,
  normalizationMode,
  samples,
  tieLines = [],
  regions = [],
  conditionText,
  zoomWindow = { aMin: 0, bMin: 0, cMin: 0 },
}: TernaryChartCardProps) {
  const [aSymbol, bSymbol, cSymbol] = point.elements;
  const normalizationLabel = normalizationMode === "at" ? "at%" : "wt%";
  const emptyMetric = normalizationMode === "at" ? "该子系统总摩尔数" : "该子系统总质量";
  const chartTitle = `${aSymbol} - ${bSymbol} - ${cSymbol}`;

  const chartRef = useRef<any>(null);

  const visibleSamples = useMemo(
    () =>
      samples.filter((sample) =>
        normalizationMode === "at" ? sample.hasAtCoordinate : sample.hasWtCoordinate,
      ),
    [normalizationMode, samples],
  );

  const hasValidCoordinate = visibleSamples.length > 0;

  const data = useMemo(() => {
    const traces: Data[] = [];
    const shownLegend = new Set<string>();

    for (const region of regions) {
      if (region.vertices.length < 3) {
        continue;
      }

      const closedVertices = [...region.vertices, region.vertices[0]];
      const legendKey = `region-${region.group}`;
      const showlegend = !shownLegend.has(legendKey);
      shownLegend.add(legendKey);

      traces.push({
        type: "scatterternary",
        mode: "lines",
        name: `多相区：${region.group}`,
        legendgroup: legendKey,
        showlegend,
        a: closedVertices.map((v) => v.a),
        b: closedVertices.map((v) => v.b),
        c: closedVertices.map((v) => v.c),
        fill: "toself",
        fillcolor: region.fillColor ?? "rgba(120,120,120,0.2)",
        line: {
          color: region.borderColor ?? "#333333",
          width: 1.2,
        },
        hovertemplate: `多相区：${region.label}<br>分组：${region.group}<br>顶点数：${region.vertices.length}<extra></extra>`,
        opacity: region.opacity ?? 0.6,
      } as unknown as Data);
    }

    for (const line of tieLines) {
      const legendKey = `line-${line.group}`;
      const showlegend = !shownLegend.has(legendKey);
      shownLegend.add(legendKey);

      traces.push({
        type: "scatterternary",
        mode: "lines",
        name: `结线：${line.group}`,
        legendgroup: legendKey,
        showlegend,
        a: [line.start.a, line.end.a],
        b: [line.start.b, line.end.b],
        c: [line.start.c, line.end.c],
        line: {
          color: line.color ?? "#222222",
          width: line.width ?? 1.4,
          dash: line.dash ?? "solid",
        },
        hovertemplate: `结线：${line.label}<br>分组：${line.group}<br>${aSymbol}：%{a:.2f}%<br>${bSymbol}：%{b:.2f}%<br>${cSymbol}：%{c:.2f}%<extra></extra>`,
      } as unknown as Data);
    }

    for (const sample of visibleSamples) {
      const legendKey = `point-${sample.source}`;
      const showlegend = !shownLegend.has(legendKey);
      const sourceLabel = sample.source === "current" ? "当前" : "历史";
      shownLegend.add(legendKey);

      traces.push({
        type: "scatterternary",
        mode: "markers+text",
        name: sample.source === "current" ? "点：当前" : "点：历史",
        legendgroup: legendKey,
        showlegend,
        a: [normalizationMode === "at" ? sample.atPercent[0] : sample.wtPercent[0]],
        b: [normalizationMode === "at" ? sample.atPercent[1] : sample.wtPercent[1]],
        c: [normalizationMode === "at" ? sample.atPercent[2] : sample.wtPercent[2]],
        text: [sample.label],
        textposition: "top center",
        textfont: {
          size: 11,
          color: "#1f1f1f",
          family: "Times New Roman, Georgia, serif",
        },
        customdata: [[sample.label, sourceLabel, sample.snapshotTime]],
        marker: {
          size: sample.source === "current" ? 10 : 8,
          color: sample.source === "current" ? "#111111" : "#505050",
          symbol: sample.source === "current" ? "circle" : "square",
          opacity: 1,
          line: {
            width: 1,
            color: "#ffffff",
          },
        },
        hovertemplate:
          `样本：%{customdata[0]}<br>来源：%{customdata[1]}<br>时间：%{customdata[2]}<br>${aSymbol}：%{a:.4f}% (${normalizationLabel})<br>${bSymbol}：%{b:.4f}% (${normalizationLabel})<br>${cSymbol}：%{c:.4f}% (${normalizationLabel})<extra></extra>`,
      } as unknown as Data);
    }

    return traces;
  }, [aSymbol, bSymbol, cSymbol, normalizationLabel, normalizationMode, regions, tieLines, visibleSamples]);

  const layout = useMemo(
    () => ({
      paper_bgcolor: "#f5f5f5",
      plot_bgcolor: "#f5f5f5",
      margin: { l: 28, r: 150, t: 56, b: 42 },
      font: {
        color: "#1f1f1f",
        family: "Times New Roman, Georgia, serif",
      },
      showlegend: true,
      title: {
        text: conditionText ? `${chartTitle}<br><sup>${conditionText}</sup>` : chartTitle,
        font: {
          size: 16,
          color: "#1f1f1f",
          family: "Times New Roman, Georgia, serif",
        },
        x: 0.5,
        xanchor: "center",
      },
      legend: {
        orientation: "v",
        bgcolor: "rgba(245,245,245,0.98)",
        bordercolor: "#808080",
        borderwidth: 1,
        x: 1.02,
        y: 1,
        xanchor: "left",
        yanchor: "top",
        font: {
          size: 11,
          color: "#1f1f1f",
          family: "Times New Roman, Georgia, serif",
        },
      },
      ternary: {
        sum: 100,
        domain: { x: [0.02, 0.82], y: [0.05, 0.98] },
        bgcolor: "#f5f5f5",
        aaxis: {
          title: {
            text: aSymbol,
            font: {
              size: 14,
              color: "#1f1f1f",
              family: "Times New Roman, Georgia, serif",
            },
          },
          ticksuffix: "",
          dtick: 20,
          tick0: 0,
          showgrid: true,
          showline: true,
          showticklabels: true,
          min: zoomWindow.aMin,
          linewidth: 1.8,
          linecolor: "#000000",
          tickcolor: "#000000",
          tickfont: {
            size: 11,
            color: "#1f1f1f",
            family: "Times New Roman, Georgia, serif",
          },
          gridcolor: "#cdcdcd",
          gridwidth: 1,
        },
        baxis: {
          title: {
            text: bSymbol,
            font: {
              size: 14,
              color: "#1f1f1f",
              family: "Times New Roman, Georgia, serif",
            },
          },
          ticksuffix: "",
          dtick: 20,
          tick0: 0,
          showgrid: true,
          showline: true,
          showticklabels: true,
          min: zoomWindow.bMin,
          linewidth: 1.8,
          linecolor: "#000000",
          tickcolor: "#000000",
          tickfont: {
            size: 11,
            color: "#1f1f1f",
            family: "Times New Roman, Georgia, serif",
          },
          gridcolor: "#cdcdcd",
          gridwidth: 1,
        },
        caxis: {
          title: {
            text: cSymbol,
            font: {
              size: 14,
              color: "#1f1f1f",
              family: "Times New Roman, Georgia, serif",
            },
          },
          ticksuffix: "",
          dtick: 20,
          tick0: 0,
          showgrid: true,
          showline: true,
          showticklabels: true,
          min: zoomWindow.cMin,
          linewidth: 1.8,
          linecolor: "#000000",
          tickcolor: "#000000",
          tickfont: {
            size: 11,
            color: "#1f1f1f",
            family: "Times New Roman, Georgia, serif",
          },
          gridcolor: "#cdcdcd",
          gridwidth: 1,
        },
      },
    } as Partial<Layout>),
    [aSymbol, bSymbol, cSymbol, chartTitle, conditionText, zoomWindow],
  );

  const config: Partial<Config> = {
    responsive: true,
    displaylogo: false,
    displayModeBar: false,
  };

  const exportImage = async (format: "png" | "svg") => {
    if (!chartRef.current || typeof (plotlyRuntime as any).downloadImage !== "function") {
      return;
    }

    await (plotlyRuntime as any).downloadImage(chartRef.current, {
      format,
      filename: buildExportFileName(chartTitle, format),
      width: 1600,
      height: 1200,
    });
  };

  return (
    <article className="rounded-lg border border-neutral-300 bg-gray-50 p-3 shadow-sm">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-center text-sm font-semibold tracking-wide text-neutral-900">{chartTitle}</h3>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void exportImage("png");
            }}
            className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-[11px] text-neutral-900 transition hover:bg-neutral-100"
          >
            导出 PNG
          </button>
          <button
            type="button"
            onClick={() => {
              void exportImage("svg");
            }}
            className="rounded border border-neutral-400 bg-gray-50 px-2 py-1 text-[11px] text-neutral-900 transition hover:bg-neutral-100"
          >
            导出 SVG
          </button>
        </div>
      </div>

      {hasValidCoordinate ? (
        <Plot
          data={data}
          layout={layout}
          config={config}
          useResizeHandler
          onInitialized={(figure: unknown, graphDiv: unknown) => {
            chartRef.current = graphDiv;
            return figure;
          }}
          onUpdate={(figure: unknown, graphDiv: unknown) => {
            chartRef.current = graphDiv;
            return figure;
          }}
          style={{ width: "100%", height: "460px" }}
        />
      ) : (
        <div className="flex h-[460px] items-center justify-center rounded-xl border border-dashed border-neutral-300 text-center text-sm text-neutral-600">
          当前三元子系统的{emptyMetric}为 0，无法绘制有效坐标点。
        </div>
      )}

      <div className="mt-2 grid grid-cols-3 gap-2 text-xs text-neutral-800 md:text-sm">
        <p className="rounded border border-neutral-300 bg-neutral-50 px-2 py-1 text-center">{aSymbol}</p>
        <p className="rounded border border-neutral-300 bg-neutral-50 px-2 py-1 text-center">{bSymbol}</p>
        <p className="rounded border border-neutral-300 bg-neutral-50 px-2 py-1 text-center">{cSymbol}</p>
      </div>
      <div className="mt-2 flex items-center justify-between text-[11px] text-neutral-600">
        <span>点数：{visibleSamples.length}</span>
        <span>模式：{normalizationLabel}</span>
      </div>
    </article>
  );
}


