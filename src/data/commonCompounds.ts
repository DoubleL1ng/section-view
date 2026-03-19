export interface CommonCompound {
  formula: string;
  category: "oxide" | "silicate" | "carbonate" | "sulfide" | "halide";
  weight: number;
}

export const COMMON_COMPOUNDS: CommonCompound[] = [
  // oxides
  { formula: "SiO2", category: "oxide", weight: 1.0 },
  { formula: "Al2O3", category: "oxide", weight: 0.96 },
  { formula: "Fe2O3", category: "oxide", weight: 0.95 },
  { formula: "Fe3O4", category: "oxide", weight: 0.92 },
  { formula: "FeO", category: "oxide", weight: 0.9 },
  { formula: "TiO2", category: "oxide", weight: 0.9 },
  { formula: "MgO", category: "oxide", weight: 0.9 },
  { formula: "CaO", category: "oxide", weight: 0.9 },
  { formula: "Na2O", category: "oxide", weight: 0.85 },
  { formula: "K2O", category: "oxide", weight: 0.85 },
  { formula: "MnO", category: "oxide", weight: 0.82 },
  { formula: "Cr2O3", category: "oxide", weight: 0.8 },

  // silicates
  { formula: "MgSiO3", category: "silicate", weight: 0.92 },
  { formula: "CaSiO3", category: "silicate", weight: 0.9 },
  { formula: "Mg2SiO4", category: "silicate", weight: 0.9 },
  { formula: "Fe2SiO4", category: "silicate", weight: 0.88 },
  { formula: "Ca2SiO4", category: "silicate", weight: 0.85 },
  { formula: "NaAlSi3O8", category: "silicate", weight: 0.86 },
  { formula: "KAlSi3O8", category: "silicate", weight: 0.86 },
  { formula: "CaAl2Si2O8", category: "silicate", weight: 0.86 },

  // carbonates
  { formula: "CaCO3", category: "carbonate", weight: 0.9 },
  { formula: "MgCO3", category: "carbonate", weight: 0.85 },
  { formula: "FeCO3", category: "carbonate", weight: 0.82 },
  { formula: "Na2CO3", category: "carbonate", weight: 0.8 },
  { formula: "K2CO3", category: "carbonate", weight: 0.8 },

  // sulfides
  { formula: "FeS2", category: "sulfide", weight: 0.88 },
  { formula: "FeS", category: "sulfide", weight: 0.84 },
  { formula: "CuFeS2", category: "sulfide", weight: 0.8 },
  { formula: "ZnS", category: "sulfide", weight: 0.8 },
  { formula: "PbS", category: "sulfide", weight: 0.75 },

  // halides
  { formula: "NaCl", category: "halide", weight: 0.92 },
  { formula: "KCl", category: "halide", weight: 0.9 },
  { formula: "CaF2", category: "halide", weight: 0.82 },
  { formula: "MgCl2", category: "halide", weight: 0.8 },
  { formula: "FeCl2", category: "halide", weight: 0.75 },
];

