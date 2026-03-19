import { describe, expect, it } from "vitest";
import type { SectionViewSnapshot } from "../types/chemistry";
import {
  addSectionViewSnapshot,
  formatSnapshotName,
  MAX_SNAPSHOT_COUNT,
  readSectionViewSnapshots,
  removeSectionViewSnapshot,
  SNAPSHOT_SCHEMA_VERSION,
  SNAPSHOT_STORAGE_KEY,
} from "./snapshotStorage";

interface MemoryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

function createMemoryStorage(): MemoryStorage {
  const map = new Map<string, string>();

  return {
    getItem(key: string): string | null {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string): void {
      map.set(key, value);
    },
  };
}

function makeSnapshot(id: string, name?: string): SectionViewSnapshot {
  return {
    id,
    name: name ?? `快照 ${id}`,
    version: SNAPSHOT_SCHEMA_VERSION,
    createdAt: new Date("2026-03-18T08:00:00.000Z").toISOString(),
    appState: {
      selectedSymbols: ["Fe", "O", "Si"],
      massBySymbol: { Fe: 58, O: 30, Si: 12 },
      customFormulaPool: ["Fe2SiO4"],
      ternaryNormalizationMode: "at",
    },
    reverseState: {
      activeSymbols: ["Fe", "O", "Si"],
      massBySymbol: { Fe: 58, O: 30, Si: 12 },
      attachedEnabled: true,
      attachedSymbols: ["Si"],
      inputMode: "wt",
      modeValueBySymbol: { Fe: "58", O: "30", Si: "12" },
      ingredientDrafts: [
        { id: "ing-1", formula: "Fe2O3" },
        { id: "ing-2", formula: "SiO2" },
      ],
      anchorIngredientId: "ing-1",
      anchorMassInput: "10",
    },
  };
}

describe("snapshot storage", () => {
  it("returns empty list for broken json", () => {
    const storage = createMemoryStorage();
    storage.setItem(SNAPSHOT_STORAGE_KEY, "{broken-json");

    expect(readSectionViewSnapshots(storage)).toEqual([]);
  });

  it("writes and reads snapshots roundtrip", () => {
    const storage = createMemoryStorage();
    const snapshotA = makeSnapshot("a");

    addSectionViewSnapshot(snapshotA, storage);
    const loaded = readSectionViewSnapshots(storage);

    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("a");
    expect(loaded[0].appState.selectedSymbols).toEqual(["Fe", "O", "Si"]);
  });

  it("keeps latest snapshot first and respects max count", () => {
    const storage = createMemoryStorage();

    for (let index = 0; index < MAX_SNAPSHOT_COUNT + 2; index += 1) {
      addSectionViewSnapshot(makeSnapshot(String(index)), storage);
    }

    const loaded = readSectionViewSnapshots(storage);
    expect(loaded).toHaveLength(MAX_SNAPSHOT_COUNT);
    expect(loaded[0].id).toBe(String(MAX_SNAPSHOT_COUNT + 1));
  });

  it("removes snapshot by id", () => {
    const storage = createMemoryStorage();

    addSectionViewSnapshot(makeSnapshot("a"), storage);
    addSectionViewSnapshot(makeSnapshot("b"), storage);

    const afterDelete = removeSectionViewSnapshot("a", storage);
    expect(afterDelete).toHaveLength(1);
    expect(afterDelete[0].id).toBe("b");
  });

  it("skips unknown snapshot versions", () => {
    const storage = createMemoryStorage();
    const valid = makeSnapshot("valid");
    const invalidVersion = {
      ...makeSnapshot("invalid"),
      version: 999,
    };

    storage.setItem(
      SNAPSHOT_STORAGE_KEY,
      JSON.stringify([invalidVersion, valid]),
    );

    const loaded = readSectionViewSnapshots(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("valid");
  });

  it("formats fallback snapshot name", () => {
    const date = new Date("2026-03-18T09:01:02.000Z");
    const expected = [
      date.getFullYear(),
      String(date.getMonth() + 1).padStart(2, "0"),
      String(date.getDate()).padStart(2, "0"),
    ].join("-");
    const expectedTime = [
      String(date.getHours()).padStart(2, "0"),
      String(date.getMinutes()).padStart(2, "0"),
      String(date.getSeconds()).padStart(2, "0"),
    ].join(":");

    const name = formatSnapshotName(date);
    expect(name).toBe(`快照 ${expected} ${expectedTime}`);
  });

  it("defaults attached fields for legacy reverse snapshot payload", () => {
    const storage = createMemoryStorage();
    const snapshot = makeSnapshot("legacy");
    const {
      attachedEnabled: _attachedEnabled,
      attachedSymbols: _attachedSymbols,
      ...legacyReverseState
    } = snapshot.reverseState;

    storage.setItem(
      SNAPSHOT_STORAGE_KEY,
      JSON.stringify([
        {
          ...snapshot,
          reverseState: legacyReverseState,
        },
      ]),
    );

    const loaded = readSectionViewSnapshots(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].reverseState.attachedEnabled).toBe(false);
    expect(loaded[0].reverseState.attachedSymbols).toEqual([]);
  });

  it("accepts legacy totalMassInput field without persisting it", () => {
    const storage = createMemoryStorage();
    const snapshot = makeSnapshot("legacy-total");

    storage.setItem(
      SNAPSHOT_STORAGE_KEY,
      JSON.stringify([
        {
          ...snapshot,
          reverseState: {
            ...snapshot.reverseState,
            totalMassInput: "2.5",
          },
        },
      ]),
    );

    const loaded = readSectionViewSnapshots(storage);
    expect(loaded).toHaveLength(1);
    expect(loaded[0].id).toBe("legacy-total");
    expect(loaded[0].reverseState.totalMassInput).toBeUndefined();
  });
});

