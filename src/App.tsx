import { useEffect, useMemo, useState } from "react";
import CalculatorPage from "./pages/CalculatorPage";
import EpmaDataPage from "./pages/EpmaDataPage";
import TernaryPlotPage from "./pages/TernaryPlotPage";

type PageKey = "calculator" | "ternary" | "epma";

const PAGE_LABELS: Record<PageKey, string> = {
  calculator: "逆向配料计算器",
  ternary: "三元相图工作台",
  epma: "EPMA清洗筛选",
};

function readPageFromHash(hash: string): PageKey {
  const value = hash.replace(/^#/, "").trim().toLowerCase();
  if (value === "ternary") {
    return "ternary";
  }
  if (value === "epma") {
    return "epma";
  }
  return "calculator";
}

function writeHash(page: PageKey) {
  const nextHash = `#${page}`;
  if (globalThis.location.hash !== nextHash) {
    globalThis.history.replaceState(null, "", nextHash);
  }
}

export default function App() {
  const [page, setPage] = useState<PageKey>(() => readPageFromHash(globalThis.location.hash));

  useEffect(() => {
    writeHash(page);
  }, [page]);

  useEffect(() => {
    const handleHashChange = () => {
      setPage(readPageFromHash(globalThis.location.hash));
    };

    globalThis.addEventListener("hashchange", handleHashChange);
    return () => {
      globalThis.removeEventListener("hashchange", handleHashChange);
    };
  }, []);

  const pageContent = useMemo(() => {
    if (page === "ternary") {
      return <TernaryPlotPage />;
    }
    if (page === "epma") {
      return <EpmaDataPage />;
    }
    return <CalculatorPage />;
  }, [page]);

  return (
    <div className="min-h-screen bg-[radial-gradient(circle_at_top,#ffffff_0%,#f7f7f7_45%,#f1f1f1_100%)]">
      <div className="mx-auto w-full max-w-[1600px] px-4 pt-5 md:px-6 lg:px-8">
        <nav className="sticky top-4 z-40 rounded-2xl border border-neutral-300 bg-white/90 p-2 backdrop-blur">
          <div className="flex flex-wrap items-center gap-2">
            {(["calculator", "ternary", "epma"] as PageKey[]).map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setPage(item)}
                className={`rounded-lg px-3 py-2 text-sm transition ${
                  page === item
                    ? "border border-neutral-400 bg-neutral-900 text-white"
                    : "border border-transparent bg-transparent text-neutral-700 hover:border-neutral-300 hover:bg-neutral-100 hover:text-neutral-900"
                }`}
              >
                {PAGE_LABELS[item]}
              </button>
            ))}
          </div>
        </nav>
      </div>

      {pageContent}
    </div>
  );
}
