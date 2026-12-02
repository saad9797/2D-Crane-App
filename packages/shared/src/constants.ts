/**
 * Fixed vocabularies and limits shared by the API, the web app and the engine.
 * Rule IDs (F-xx) refer to the formula table in RESEARCH_NOTES.md.
 */

/** F-01: IS 3177:1999 Annex E-2, preferred series R10 (tonnes), up to the 50 t this app covers. */
export const CAPACITY_SERIES_T = [1, 1.25, 1.6, 2, 2.5, 3.2, 4, 5, 6.3, 8, 10, 12.5, 16, 20, 25, 32, 40, 50] as const;

/** Only the top-running single-girder crane with underhung hoist is built (matches the company sample). */
export const CRANE_TYPES = ['single-girder'] as const;
export type CraneType = (typeof CRANE_TYPES)[number];
export const CRANE_TYPE_LABEL: Record<CraneType, string> = { 'single-girder': 'Single girder, top-running' };

export const DUTY_GROUPS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Plain-language duty descriptors, summary of FEM A1-A8 (RESEARCH_NOTES §2.2, Low). */
export const DUTY_DESCRIPTION: Record<number, string> = {
  1: 'Light, occasional use',
  2: 'Light, occasional use',
  3: 'Moderate service',
  4: 'Moderate service',
  5: 'Regular, intensive service',
  6: 'Regular, intensive service',
  7: 'Very intensive, continuous',
  8: 'Very intensive, continuous',
};

/**
 * Mechanism groups (ISO 4301 M1-M8). The FEM equivalents below are the secondary-source correspondence
 * M3=1Bm, M4=1Am, M5=2m, M6=3m, M7=4m, M8=5m (RESEARCH_NOTES §2.2, Medium); M1 and M2 have none verified.
 */
export const MECH_GROUPS = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'] as const;
export type MechGroup = (typeof MECH_GROUPS)[number];
export const FEM_MECH: Partial<Record<MechGroup, string>> = { M3: '1Bm', M4: '1Am', M5: '2m', M6: '3m', M7: '4m', M8: '5m' };
export const mechLabel = (g: MechGroup): string => (FEM_MECH[g] ? `${g} (FEM ${FEM_MECH[g]})` : g);

export const DRIVE_TYPES = ['stepless', 'two-speed', 'single-speed'] as const;
export type DriveType = (typeof DRIVE_TYPES)[number];
export const DRIVE_LABEL: Record<DriveType, string> = { stepless: 'STEPLESS', 'two-speed': '2-SPEED', 'single-speed': '1-SPEED' };

export const SHEET_STATUSES = ['preliminary', 'offer', 'issued'] as const;
export type SheetStatus = (typeof SHEET_STATUSES)[number];
export const STATUS_LABEL: Record<SheetStatus, string> = { preliminary: 'PRELIMINARY', offer: 'FOR OFFER', issued: 'ISSUED' };
/** Text of the vertical stamp box on the sheet. */
export const STATUS_STAMP: Record<SheetStatus, string> = {
  preliminary: 'PRELIMINARY DRAWING / OFFER ONLY',
  offer: 'FOR OFFER ONLY / NOT FOR CONSTRUCTION',
  issued: 'ISSUED / NOT FOR FABRICATION UNTIL APPROVED',
};

export const RAIL_TYPES = ['auto', 'F50x30', 'A45', 'A55', 'A65', 'A75', 'A100'] as const;
export type RailType = (typeof RAIL_TYPES)[number];
export type RailSection = Exclude<RailType, 'auto'>;

/** F-14: DIN 536 sections (wirthrail.com), plus the flat 50x30 rail of the sample (kg/m = 0.05 x 0.03 x 7850), mm. */
export const RAIL_SECTIONS: Record<RailSection, { headWidth: number; height: number; baseWidth: number; kgPerM: number; label: string }> = {
  F50x30: { headWidth: 50, height: 30, baseWidth: 50, kgPerM: 11.8, label: 'Flat 50x30' },
  A45: { headWidth: 45, height: 55, baseWidth: 125, kgPerM: 22.1, label: 'DIN 536 A45' },
  A55: { headWidth: 55, height: 65, baseWidth: 150, kgPerM: 31.8, label: 'DIN 536 A55' },
  A65: { headWidth: 65, height: 75, baseWidth: 175, kgPerM: 43.1, label: 'DIN 536 A65' },
  A75: { headWidth: 75, height: 85, baseWidth: 200, kgPerM: 56.2, label: 'DIN 536 A75' },
  A100: { headWidth: 100, height: 95, baseWidth: 200, kgPerM: 74.3, label: 'DIN 536 A100' },
};

/** F-13: eotconnect.com wheel-load table (the blog's own, Low); flat 50x30 uses the blog's 50x50 square-bar figure. kN */
export const RAIL_LOAD_LIMIT_KN: Record<RailSection, number> = { F50x30: 75, A45: 100, A55: 150, A65: 200, A75: 260, A100: 380 };

/** F-09: IS 3177 cl. 8.6.6 standard diameters (160-500) with Demag DRS catalogue max load per wheel (t). */
export const WHEEL_SERIES = [
  { diameter: 160, maxLoadT: 7 },
  { diameter: 200, maxLoadT: 10 },
  { diameter: 250, maxLoadT: 16 },
  { diameter: 315, maxLoadT: 22 },
  { diameter: 400, maxLoadT: 30 },
  { diameter: 500, maxLoadT: 40 },
] as const;

export const GRAVITY = 9.81;

/**
 * Engineering constants in one place, each tagged with where it comes from.
 * "standard" = read in a standards body / industry-association document; "house-default" = my choice.
 */
export const CONFIG = {
  /** F-03: CMAA 74 §3.6.1, wheelbase >= span/8. standard */
  minWheelbaseRatio: 1 / 8,
  /** F-08: CMAA 74 girder deflection limit, L/888 (rated load + trolley, no impact). standard (CMAA); FEM/EN value NOT verified */
  deflectionDivisor: 888,
  /** F-04: Young's modulus of structural steel, Pa. house-default (200 GPa; 210 GPa is also common) */
  steelE: 200e9,
  /** F-10 hint thresholds; the sample (10 t / 25 m single girder) must not trigger them. house-default, Low-Medium sources */
  doubleGirderHintCapacityT: 15,
  doubleGirderHintSpanM: 30,
  /** Trolley + hoist mass when not given, as a share of capacity. house-default (Estimate) */
  trolleyMassShare: 0.1,
} as const;

/** Hard input ranges. */
export const LIMITS = {
  spanM: { min: 5, max: 31.5, step: 0.1 },
  liftHeightM: { min: 2, max: 30, step: 0.1 },
  trolleyPositionPct: { min: 0, max: 100, step: 1 },
  dutyGroup: { min: 1, max: 8, step: 1 },
  hoistSpeedFastMpm: { min: 0.5, max: 40, step: 0.1 },
  hoistSpeedSlowMpm: { min: 0.1, max: 10, step: 0.1 },
  traverseSpeedMpm: { min: 1, max: 60, step: 1 },
  travelSpeedMpm: { min: 1, max: 80, step: 1 },
  supplyVoltageV: { min: 100, max: 1000, step: 1 },
  controlVoltageV: { min: 12, max: 230, step: 1 },
  trolleyWeightT: { min: 0.05, max: 20, step: 0.01 },
  craneWeightT: { min: 0.2, max: 200, step: 0.01 },
  supplyPowerKw: { min: 0.5, max: 500, step: 0.1 },
  wallClearanceMm: { min: 100, max: 2000, step: 5 },
  hookApproachMm: { min: 300, max: 3000, step: 10 },
  railHeightAboveFloorMm: { min: 2000, max: 40000, step: 1 },
  pendantHeightMm: { min: 500, max: 2500, step: 50 },
} as const;

/** 2: single-girder-only model with FEM groups, electrical data and sheet metadata. */
export const SCHEMA_VERSION = 2;
/** Bump when drawing or derivation rules change, so saved versions record which engine produced their checks. */
export const ENGINE_VERSION = 2;
export const NAME_MAX = 120;
export const NOTES_MAX = 2000;

/** Demo account created by `npm run db:seed`; shown on the login page. Public by design. */
export const DEMO_USER = { email: 'demo@example.com', password: 'CraneDemo2026!' } as const;
