import { useMemo, useState } from "react";
import ReverseBatchCalculator from "../components/ReverseBatchCalculator";
import { calculateGlobalComposition, formatNumber } from "../lib/chemistry";

interface CompositionPayload {
  selectedSymbols: string[];
  massBySymbol: Record<string, number>;
}

const INITIAL_SYMBOLS = ["Fe", "O", "Si"];
const INITIAL_MASS_MAP: Record<string, number> = {
  Fe: 58,
  O: 30,
  Si: 12,
};

export default function CalculatorPage() {
  const [latestSolved, setLatestSolved] = useState<CompositionPayload>({
    selectedSymbols: INITIAL_SYMBOLS,
    massBySymbol: INITIAL_MASS_MAP,
  });

  const globalResult = useMemo(
    () =>
      calculateGlobalComposition(latestSolved.selectedSymbols, latestSolved.massBySymbol),
    [latestSolved],
  );

  return (
    <main className="mx-auto flex min-h-screen w-full max-w-[1400px] flex-col gap-6 bg-gray-100 px-4 py-6 md:px-6 lg:px-8">
      <header className="rounded-3xl border border-neutral-300 bg-gray-50 p-6 shadow-sm">
        <p className="text-xs uppercase tracking-[0.35em] text-neutral-500">配料与相图平台</p>
        <h1 className="mt-3 text-3xl font-semibold text-neutral-900 md:text-4xl">逆向配料计算器</h1>
        <p className="mt-3 max-w-3xl text-sm text-neutral-700 md:text-base">
          该页面只保留逆向配料计算，不再驱动三元相图。三元相图请切换到独立页面手动输入元素和 wt%。
        </p>
      </header>

      <ReverseBatchCalculator
        initialSymbols={INITIAL_SYMBOLS}
        initialMassBySymbol={INITIAL_MASS_MAP}
        onSolvedCompositionChange={(payload) => {
          setLatestSolved({
            selectedSymbols: payload.selectedSymbols,
            massBySymbol: payload.massBySymbol,
          });
        }}
      />

      <section className="rounded-2xl border border-neutral-300 bg-gray-50 p-4 md:p-5">
        <h2 className="text-lg font-medium text-neutral-900">当前求解组成（只读）</h2>
        <p className="mt-1 text-xs text-neutral-600">用于快速核对逆向求解结果，不参与三元相图绘制。</p>

        <div className="mt-3 overflow-x-auto">
          <table className="min-w-full text-left text-xs text-neutral-700 md:text-sm">
            <thead>
              <tr className="border-b border-neutral-300 text-neutral-900">
                <th className="px-2 py-2">元素</th>
                <th className="px-2 py-2">质量 (g)</th>
                <th className="px-2 py-2">wt%</th>
                <th className="px-2 py-2">摩尔数 (mol)</th>
                <th className="px-2 py-2">at%</th>
              </tr>
            </thead>
            <tbody>
              {globalResult.rows.length === 0 ? (
                <tr>
                  <td className="px-2 py-3 text-neutral-500" colSpan={5}>
                    暂无数据，请先在上方计算器输入并求解。
                  </td>
                </tr>
              ) : (
                globalResult.rows.map((row) => (
                  <tr key={row.symbol} className="border-b border-neutral-200">
                    <td className="px-2 py-2 font-semibold text-neutral-900">{row.symbol}</td>
                    <td className="px-2 py-2">{formatNumber(row.mass)}</td>
                    <td className="px-2 py-2">{formatNumber(row.wtPercent)}</td>
                    <td className="px-2 py-2">{formatNumber(row.moles)}</td>
                    <td className="px-2 py-2">{formatNumber(row.atPercent)}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}



