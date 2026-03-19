import type {
  ReverseBatchSnapshotState,
  SectionViewSnapshot,
  TernaryNormalizationMode,
} from "../types/chemistry";

interface SnapshotStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const SNAPSHOT_SCHEMA_VERSION = 1;
export const SNAPSHOT_STORAGE_KEY = "section-view.snapshots.v1";
export const MAX_SNAPSHOT_COUNT = 20;

function getBrowserStorage(): SnapshotStorageLike | null {
  if (typeof globalThis === "undefined") {
    return null;
  }

  const maybeStorage = (globalThis as { localStorage?: SnapshotStorageLike }).localStorage;
  if (!maybeStorage) {
    return null;
  }

  return maybeStorage;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function normalizeStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function normalizeNumberMap(value: unknown): Record<string, number> {
  if (!isObject(value)) {
    return {};
  }

  const map: Record<string, number> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0) {
      continue;
    }

    map[key] = raw;
  }

  return map;
}

function normalizeStringMap(value: unknown): Record<string, string> {
  if (!isObject(value)) {
    return {};
  }

  const map: Record<string, string> = {};
  for (const [key, raw] of Object.entries(value)) {
    if (typeof raw !== "string") {
      continue;
    }

    map[key] = raw;
  }

  return map;
}

function normalizeReverseState(value: unknown): ReverseBatchSnapshotState | null {
  if (!isObject(value)) {
    return null;
  }

  const inputModeRaw = value.inputMode;
  if (inputModeRaw !== "mass" && inputModeRaw !== "wt" && inputModeRaw !== "at") {
    return null;
  }

  const ingredientDraftsRaw = Array.isArray(value.ingredientDrafts)
    ? value.ingredientDrafts
    : [];

  const ingredientDrafts = ingredientDraftsRaw
    .filter((item): item is Record<string, unknown> => isObject(item))
    .map((item) => {
      const id = typeof item.id === "string" ? item.id.trim() : "";
      const formula = typeof item.formula === "string" ? item.formula : "";
      if (!id) {
        return null;
      }

      return {
        id,
        formula,
      };
    })
    .filter((item): item is { id: string; formula: string } => !!item);

  const activeSymbols = normalizeStringArray(value.activeSymbols);
  const activeSymbolSet = new Set(activeSymbols);
  const attachedSymbols = normalizeStringArray(value.attachedSymbols).filter((symbol) =>
    activeSymbolSet.has(symbol),
  );

  return {
    activeSymbols,
    massBySymbol: normalizeNumberMap(value.massBySymbol),
    attachedEnabled: value.attachedEnabled === true,
    attachedSymbols,
    inputMode: inputModeRaw,
    modeValueBySymbol: normalizeStringMap(value.modeValueBySymbol),
    ingredientDrafts,
    anchorIngredientId:
      typeof value.anchorIngredientId === "string" ? value.anchorIngredientId : "",
    anchorMassInput:
      typeof value.anchorMassInput === "string" ? value.anchorMassInput : "10",
  };
}

function normalizeSnapshot(raw: unknown): SectionViewSnapshot | null {
  if (!isObject(raw)) {
    return null;
  }

  const version = raw.version;
  if (version !== SNAPSHOT_SCHEMA_VERSION) {
    return null;
  }

  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const createdAt = typeof raw.createdAt === "string" ? raw.createdAt : "";
  if (!id || !name || !createdAt) {
    return null;
  }

  const appState = isObject(raw.appState) ? raw.appState : null;
  if (!appState) {
    return null;
  }

  const ternaryNormalizationMode = appState.ternaryNormalizationMode;
  if (ternaryNormalizationMode !== "at" && ternaryNormalizationMode !== "wt") {
    return null;
  }

  const reverseState = normalizeReverseState(raw.reverseState);
  if (!reverseState) {
    return null;
  }

  return {
    id,
    name,
    version: SNAPSHOT_SCHEMA_VERSION,
    createdAt,
    appState: {
      selectedSymbols: normalizeStringArray(appState.selectedSymbols),
      massBySymbol: normalizeNumberMap(appState.massBySymbol),
      customFormulaPool: normalizeStringArray(appState.customFormulaPool),
      ternaryNormalizationMode: ternaryNormalizationMode as TernaryNormalizationMode,
    },
    reverseState,
  };
}

export function readSectionViewSnapshots(
  storage: SnapshotStorageLike | null = getBrowserStorage(),
): SectionViewSnapshot[] {
  if (!storage) {
    return [];
  }

  const rawText = storage.getItem(SNAPSHOT_STORAGE_KEY);
  if (!rawText) {
    return [];
  }

  try {
    const parsed = JSON.parse(rawText);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      .map((item) => normalizeSnapshot(item))
      .filter((item): item is SectionViewSnapshot => !!item);
  } catch {
    return [];
  }
}

export function writeSectionViewSnapshots(
  snapshots: SectionViewSnapshot[],
  storage: SnapshotStorageLike | null = getBrowserStorage(),
): void {
  if (!storage) {
    return;
  }

  const payload = snapshots
    .map((item) => normalizeSnapshot(item))
    .filter((item): item is SectionViewSnapshot => !!item);

  storage.setItem(SNAPSHOT_STORAGE_KEY, JSON.stringify(payload));
}

export function addSectionViewSnapshot(
  snapshot: SectionViewSnapshot,
  storage: SnapshotStorageLike | null = getBrowserStorage(),
  maxCount = MAX_SNAPSHOT_COUNT,
): SectionViewSnapshot[] {
  const normalizedSnapshot = normalizeSnapshot(snapshot);
  if (!normalizedSnapshot) {
    return readSectionViewSnapshots(storage);
  }

  const previous = readSectionViewSnapshots(storage);
  const next = [
    normalizedSnapshot,
    ...previous.filter((item) => item.id !== normalizedSnapshot.id),
  ].slice(0, Math.max(1, maxCount));

  writeSectionViewSnapshots(next, storage);
  return next;
}

export function removeSectionViewSnapshot(
  snapshotId: string,
  storage: SnapshotStorageLike | null = getBrowserStorage(),
): SectionViewSnapshot[] {
  const previous = readSectionViewSnapshots(storage);
  const next = previous.filter((item) => item.id !== snapshotId);

  writeSectionViewSnapshots(next, storage);
  return next;
}

export function formatSnapshotName(now: Date = new Date()): string {
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  const hour = String(now.getHours()).padStart(2, "0");
  const minute = String(now.getMinutes()).padStart(2, "0");
  const second = String(now.getSeconds()).padStart(2, "0");

  return `快照 ${year}-${month}-${day} ${hour}:${minute}:${second}`;
}

