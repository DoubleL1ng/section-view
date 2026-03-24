import { type ChangeEvent, useEffect, useMemo, useState } from "react";
import {
  cleanEpmaRecords,
  DEFAULT_EPMA_TOTAL_MAX,
  DEFAULT_EPMA_TOTAL_MIN,
  DEFAULT_EPMA_SPECIAL_TOTAL_DEVIATION,
  normalizeEpmaRules,
} from "../lib/epmaCleaner";
import { downloadEpmaWorkbook, saveEpmaWorkbookAs } from "../lib/epmaExporter";
import { parseEpmaTxtBatch } from "../lib/epmaParser";
import type { EpmaParseResult } from "../types/epma";

function toInputValue(value: number): string {
  return Number.isFinite(value) ? String(value) : "";
}

export default function EpmaDataPage() {
  const [fileNames, setFileNames] = useState<string[]>([]);
  const [rawText, setRawText] = useState("");
  const [parseResult, setParseResult] = useState<EpmaParseResult | null>(null);
  const [parseError, setParseError] = useState("");
  const [failedImports, setFailedImports] = useState<Array<{ fileName: string; reason: string }>>(
    [],
  );
  const [totalMinInput, setTotalMinInput] = useState(String(DEFAULT_EPMA_TOTAL_MIN));
  const [totalMaxInput, setTotalMaxInput] = useState(String(DEFAULT_EPMA_TOTAL_MAX));
  const [autoDetectSpecial, setAutoDetectSpecial] = useState(true);
  const [specialDeviationInput, setSpecialDeviationInput] = useState(
    String(DEFAULT_EPMA_SPECIAL_TOTAL_DEVIATION),
  );
  const [specialCompensationMode, setSpecialCompensationMode] = useState<"none" | "by-difference">(
    "by-difference",
  );
  const [specialTotalBasis, setSpecialTotalBasis] = useState<"raw" | "corrected">("corrected");
  const [elementMinInputMap, setElementMinInputMap] = useState<Record<string, string>>({});
  const [showOnlyRetained, setShowOnlyRetained] = useState(false);
  const [previewGroup, setPreviewGroup] = useState<"all" | "normal" | "special">("all");
  const [exportFileName, setExportFileName] = useState("EPMA.xlsx");
  const [exportNotice, setExportNotice] = useState("");

  useEffect(() => {
    if (!parseResult) {
      setElementMinInputMap({});
      return;
    }

    setElementMinInputMap((previous) => {
      const next: Record<string, string> = {};
      parseResult.elements.forEach((symbol) => {
        next[symbol] = previous[symbol] ?? "0";
      });
      return next;
    });
  }, [parseResult]);

  useEffect(() => {
    if (!parseResult) {
      setExportFileName("EPMA.xlsx");
      return;
    }

    const sample = parseResult.meta.sample?.replace(/\s+/g, "_") || "EPMA";
    const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
    setExportFileName(`${sample}_${stamp}.xlsx`);
  }, [parseResult]);

  const normalizedRules = useMemo(() => {
    const totalMin = Number.parseFloat(totalMinInput);
    const totalMax = Number.parseFloat(totalMaxInput);
    const specialTotalDeviation = Number.parseFloat(specialDeviationInput);

    const elementMinBySymbol: Record<string, number> = {};
    Object.entries(elementMinInputMap).forEach(([symbol, value]) => {
      const parsed = Number.parseFloat(value);
      elementMinBySymbol[symbol] = Number.isFinite(parsed) ? parsed : 0;
    });

    return normalizeEpmaRules(
      {
        totalMin,
        totalMax,
        elementMinBySymbol,
        autoDetectSpecial,
        specialTotalDeviation,
        specialCompensationMode,
        specialTotalBasis,
      },
      parseResult?.elements ?? [],
    );
  }, [
    autoDetectSpecial,
    elementMinInputMap,
    parseResult?.elements,
    specialCompensationMode,
    specialDeviationInput,
    specialTotalBasis,
    totalMaxInput,
    totalMinInput,
  ]);

  const cleanResult = useMemo(() => {
    if (!parseResult) {
      return null;
    }

    return cleanEpmaRecords(parseResult.records, normalizedRules, parseResult.elements);
  }, [normalizedRules, parseResult]);

  const previewRows = useMemo(() => {
    if (!cleanResult) {
      return [];
    }

    if (showOnlyRetained) {
      if (previewGroup === "normal") {
        return cleanResult.retained.filter((row) => row.groupType === "normal");
      }
      if (previewGroup === "special") {
        return cleanResult.retained.filter((row) => row.groupType === "special");
      }
      return cleanResult.retained;
    }

    if (previewGroup === "normal") {
      return cleanResult.normalProcessed;
    }
    if (previewGroup === "special") {
      return cleanResult.specialProcessed;
    }
    return cleanResult.all;
  }, [cleanResult, previewGroup, showOnlyRetained]);

  const handleFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const fileList = event.target.files;
    if (!fileList || fileList.length === 0) {
      return;
    }

    const files = Array.from(fileList);
    setFileNames(files.map((file) => file.name));
    setExportNotice("");

    try {
      const fileContents = await Promise.all(
        files.map(async (file) => ({
          fileName: file.name,
          text: await file.text(),
        })),
      );

      const batchParsed = parseEpmaTxtBatch(fileContents);
      const previewText = fileContents
        .slice(0, 2)
        .map((item) => `===== ${item.fileName} =====\n${item.text}`)
        .join("\n\n");

      setRawText(previewText);
      setParseResult(batchParsed.parsed);
      setFailedImports(batchParsed.failedFiles);

      if (batchParsed.failedFiles.length > 0 && batchParsed.successFiles > 0) {
        setParseError(
          `成功解析 ${batchParsed.successFiles}/${batchParsed.totalFiles} 个文件，部分文件失败。`,
        );
      } else if (batchParsed.failedFiles.length > 0 && batchParsed.successFiles === 0) {
        setParseError("文件解析失败，请检查输入格式。\n" + batchParsed.failedFiles[0].reason);
      } else {
        setParseError("");
      }
    } catch (error) {
      setParseResult(null);
      setFailedImports([]);
      setParseError(error instanceof Error ? error.message : "文件解析失败。");
    }
  };

  const handleExport = () => {
    if (!parseResult || !cleanResult) {
      return;
    }

    const candidate = exportFileName.trim() || "EPMA.xlsx";
    downloadEpmaWorkbook(parseResult, cleanResult, normalizedRules, candidate);
    setExportNotice("已使用默认下载方式导出。可使用“选择位置导出”指定保存路径。\n");
  };

  const handleExportAs = async () => {
    if (!parseResult || !cleanResult) {
      return;
    }

    const candidate = exportFileName.trim() || "EPMA.xlsx";
    try {
      await saveEpmaWorkbookAs(parseResult, cleanResult, normalizedRules, candidate);
      setExportNotice("导出成功。\n");
    } catch (error) {
      setExportNotice(
        error instanceof Error ? `导出失败：${error.message}` : "导出失败，请重试。",
      );
    }
  };

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1600px] flex-col gap-6 bg-gray-100 px-4 py-6 md:px-6 lg:px-8">
      <header className="rounded-lg border border-neutral-300 bg-gray-50 p-6 shadow-sm">
        <p className="text-xs uppercase tracking-[0.3em] text-neutral-500">配料与相图平台</p>
        <h1 className="mt-2 text-3xl font-semibold text-neutral-900 md:text-4xl">EPMA 清洗筛选工作台</h1>
        <p className="mt-3 max-w-4xl text-sm text-neutral-700 md:text-base">
          导入 EPMA 文本文件后，自动解析 Mass%/Atomic% 汇总区，按规则完成清洗筛选，并导出 Excel。
        </p>
      </header>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">1. 导入 TXT 文件</h2>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <input
            type="file"
            accept=".txt,text/plain"
            multiple
            onChange={handleFileChange}
            className="block w-full max-w-[420px] rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900"
          />
          <span className="text-xs text-neutral-600">
            {fileNames.length > 0 ? `当前选择 ${fileNames.length} 个文件` : "尚未选择文件"}
          </span>
        </div>
        {fileNames.length > 0 && (
          <p className="mt-2 text-xs text-neutral-600">{fileNames.join("，")}</p>
        )}
        {parseError && (
          <p className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">{parseError}</p>
        )}
        {failedImports.length > 0 && (
          <div className="mt-3 rounded-md border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-800">
            {failedImports.map((failed) => (
              <p key={failed.fileName}>- {failed.fileName}: {failed.reason}</p>
            ))}
          </div>
        )}
        {parseResult && parseResult.warnings.length > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            {parseResult.warnings.map((warning) => (
              <p key={warning}>- {warning}</p>
            ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">2. 清洗规则</h2>
        <div className="mt-3 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <label className="text-sm text-neutral-700">
            Total 下限
            <input
              type="number"
              step="0.001"
              value={totalMinInput}
              onChange={(event) => setTotalMinInput(event.target.value)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            />
          </label>
          <label className="text-sm text-neutral-700">
            Total 上限
            <input
              type="number"
              step="0.001"
              value={totalMaxInput}
              onChange={(event) => setTotalMaxInput(event.target.value)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            />
          </label>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <label className="inline-flex items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-700">
            <input
              type="checkbox"
              checked={autoDetectSpecial}
              onChange={(event) => setAutoDetectSpecial(event.target.checked)}
            />
            自动识别特殊数据
          </label>

          <label className="text-sm text-neutral-700">
            特殊判定偏差 |Total-100|
            <input
              type="number"
              step="0.1"
              min="0"
              value={specialDeviationInput}
              onChange={(event) => setSpecialDeviationInput(event.target.value)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            />
          </label>

          <label className="text-sm text-neutral-700">
            特殊数据补偿
            <select
              value={specialCompensationMode}
              onChange={(event) =>
                setSpecialCompensationMode(event.target.value as "none" | "by-difference")
              }
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            >
              <option value="by-difference">差值补偿 O = 100 - sum(非O)</option>
              <option value="none">不补偿，仅标记</option>
            </select>
          </label>

          <label className="text-sm text-neutral-700">
            特殊数据Total判定口径
            <select
              value={specialTotalBasis}
              onChange={(event) => setSpecialTotalBasis(event.target.value as "raw" | "corrected")}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
            >
              <option value="corrected">用补偿后 Total</option>
              <option value="raw">用原始 Total</option>
            </select>
          </label>
        </div>

        <div className="mt-4">
          <h3 className="text-sm font-medium text-neutral-900">元素下限阈值（Mass%）</h3>
          {!parseResult ? (
            <p className="mt-2 text-xs text-neutral-600">导入文件后自动列出元素阈值项。</p>
          ) : (
            <div className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {parseResult.elements.map((symbol) => (
                <label key={symbol} className="text-xs text-neutral-700">
                  {symbol} 最小值
                  <input
                    type="number"
                    step="0.001"
                    value={elementMinInputMap[symbol] ?? "0"}
                    onChange={(event) => {
                      const nextValue = event.target.value;
                      setElementMinInputMap((previous) => ({
                        ...previous,
                        [symbol]: nextValue,
                      }));
                    }}
                    className="mt-1 w-full rounded-md border border-neutral-300 bg-gray-50 px-2 py-1.5 text-sm text-neutral-900 outline-none focus:border-neutral-500"
                  />
                </label>
              ))}
            </div>
          )}
        </div>

        <p className="mt-3 text-xs text-neutral-600">
          当前生效规则：Total [{toInputValue(normalizedRules.totalMin)}, {toInputValue(normalizedRules.totalMax)}]；
          自动分流 {normalizedRules.autoDetectSpecial ? "开启" : "关闭"}；
          特殊补偿 {normalizedRules.specialCompensationMode}；
          特殊Total口径 {normalizedRules.specialTotalBasis}。
        </p>
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-medium text-neutral-900">3. 预览结果</h2>
          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 text-xs text-neutral-700">
              <input
                type="checkbox"
                checked={showOnlyRetained}
                onChange={(event) => setShowOnlyRetained(event.target.checked)}
              />
              仅显示保留行
            </label>
            <select
              value={previewGroup}
              onChange={(event) => setPreviewGroup(event.target.value as "all" | "normal" | "special")}
              className="rounded-md border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-700"
            >
              <option value="all">全部</option>
              <option value="normal">仅Normal</option>
              <option value="special">仅Special</option>
            </select>
          </div>
        </div>

        {!parseResult || !cleanResult ? (
          <p className="mt-3 text-xs text-neutral-600">请先导入数据文件。</p>
        ) : (
          <>
            <div className="mt-3 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-700">
              原始行数 {parseResult.records.length}；Normal {cleanResult.normalProcessed.length}；Special {cleanResult.specialProcessed.length}；
              保留 {cleanResult.retained.length}；剔除 {cleanResult.rejected.length}
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-xs text-neutral-700 md:text-sm">
                <thead>
                  <tr className="border-b border-neutral-300 text-neutral-900">
                    <th className="px-2 py-2">Point</th>
                    <th className="px-2 py-2">SourceFile</th>
                    <th className="px-2 py-2">SourceKey</th>
                    <th className="px-2 py-2">Group</th>
                    <th className="px-2 py-2">OxygenMode</th>
                    <th className="px-2 py-2">Status</th>
                    <th className="px-2 py-2">TotalRaw</th>
                    <th className="px-2 py-2">TotalUsed</th>
                    {parseResult.elements.map((symbol) => (
                      <th key={`mass-${symbol}`} className="px-2 py-2">Mass_{symbol}</th>
                    ))}
                    <th className="px-2 py-2">O_est</th>
                    <th className="px-2 py-2">GroupReason</th>
                    <th className="px-2 py-2">Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row) => (
                    <tr key={row.sourcePointKey} className="border-b border-neutral-200">
                      <td className="px-2 py-2 font-semibold text-neutral-900">{row.pointNo}</td>
                      <td className="px-2 py-2">{row.sourceFileName}</td>
                      <td className="px-2 py-2">{row.sourcePointKey}</td>
                      <td className="px-2 py-2">{row.groupType}</td>
                      <td className="px-2 py-2">{row.oxygenMode}</td>
                      <td className="px-2 py-2">{row.status}</td>
                      <td className="px-2 py-2">{row.totalRaw.toFixed(4)}</td>
                      <td className="px-2 py-2">{row.totalUsed.toFixed(4)}</td>
                      {parseResult.elements.map((symbol) => (
                        <td key={`${row.pointNo}-${symbol}`} className="px-2 py-2">
                          {(row.correctedMassByElement[symbol] ?? row.massByElement[symbol] ?? 0).toFixed(4)}
                        </td>
                      ))}
                      <td className="px-2 py-2">{row.estimatedOxygen === null ? "" : row.estimatedOxygen.toFixed(4)}</td>
                      <td className="px-2 py-2">{row.groupReason}</td>
                      <td className="px-2 py-2">{row.rejectReasons.join("; ")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">4. 导出</h2>
        <p className="mt-2 text-xs text-neutral-600">导出 xlsx 包含 Retained、Rejected、RawData、Special 四个工作表。</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <label className="min-w-[260px] flex-1 text-xs text-neutral-700">
            文件名
            <input
              value={exportFileName}
              onChange={(event) => setExportFileName(event.target.value)}
              className="mt-1 w-full rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 outline-none focus:border-neutral-500"
              placeholder="例如：R1790_R1812_merged.xlsx"
            />
          </label>

          <button
            type="button"
            disabled={!parseResult || !cleanResult}
            onClick={handleExportAs}
            className="rounded-md border border-neutral-400 bg-gray-50 px-4 py-2 text-sm text-neutral-900 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            选择位置导出
          </button>

          <button
            type="button"
            disabled={!parseResult || !cleanResult}
            onClick={handleExport}
            className="rounded-md border border-neutral-400 bg-gray-50 px-4 py-2 text-sm text-neutral-900 transition hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            快速导出
          </button>
        </div>

        {exportNotice && (
          <p className="mt-3 rounded-md border border-neutral-300 bg-white px-3 py-2 text-xs text-neutral-700">
            {exportNotice}
          </p>
        )}
      </section>

      {rawText && (
        <section className="rounded-lg border border-neutral-300 bg-gray-50 p-4 md:p-5">
          <h2 className="text-lg font-medium text-neutral-900">原始文本预览（前2个文件）</h2>
          <pre className="mt-3 max-h-80 overflow-auto rounded-md border border-neutral-300 bg-white p-3 text-xs text-neutral-700">
            {rawText}
          </pre>
        </section>
      )}
    </main>
  );
}
