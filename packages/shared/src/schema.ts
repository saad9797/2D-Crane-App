import { z } from 'zod';
import {
  CAPACITY_SERIES_T,
  CRANE_TYPES,
  DRIVE_TYPES,
  LIMITS,
  MECH_GROUPS,
  NAME_MAX,
  NOTES_MAX,
  RAIL_TYPES,
  SCHEMA_VERSION,
  SHEET_STATUSES,
} from './constants';

/** One validation finding. `path` is the input field (dot path) so the UI can highlight it. */
export interface Issue {
  path: string;
  severity: 'error' | 'warning' | 'info';
  code: string;
  message: string;
  /** How to fix it, in plain language. */
  hint?: string;
}

const stepOk = (v: number, step: number): boolean => Math.abs(v / step - Math.round(v / step)) < 1e-6;

function numberField(label: string, unit: string, min: number, max: number, step: number) {
  return z
    .number({ required_error: `${label} is required.`, invalid_type_error: `${label} must be a number (received something else).` })
    .finite(`${label} must be a finite number.`)
    .min(min, `${label} must be at least ${min}${unit ? ` ${unit}` : ''}.`)
    .max(max, `${label} must be at most ${max}${unit ? ` ${unit}` : ''}.`)
    .refine((v) => stepOk(v, step), `${label} must be in steps of ${step}${unit ? ` ${unit}` : ''}.`);
}
const lim = (l: { min: number; max: number; step: number }) => [l.min, l.max, l.step] as const;
const num = (label: string, unit: string, l: { min: number; max: number; step: number }) => numberField(label, unit, ...lim(l));
/** Optional number: `null` means "not given" (shown as TBC or estimated, never silently defaulted). */
const optNum = (label: string, unit: string, l: { min: number; max: number; step: number }) => num(label, unit, l).nullable();

function enumField<const T extends readonly [string, ...string[]]>(label: string, values: T) {
  return z.enum(values, { errorMap: () => ({ message: `${label} must be one of: ${values.join(', ')}.` }) });
}

/** Strip control / zero-width / bidi-override characters; keep everything else as plain text. */
// eslint-disable-next-line no-control-regex
const UNSAFE_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g;
export const cleanSingleLine = (s: string): string => s.replace(UNSAFE_CHARS, '').replace(/\s+/g, ' ').trim();
export const cleanMultiLine = (s: string): string => s.replace(UNSAFE_CHARS, '').replace(/\r\n?/g, '\n').trim();

const textField = (label: string, max: number) =>
  z
    .string({ required_error: `${label} is required.`, invalid_type_error: `${label} must be text.` })
    .transform(cleanSingleLine)
    .refine((s) => s.length <= max, `${label} must be at most ${max} characters.`);

export const craneInputsSchema = z
  .object({
    // --- capacity and duty ---
    craneType: enumField('Crane type', CRANE_TYPES),
    capacityT: z
      .number({ required_error: 'Capacity is required.', invalid_type_error: 'Capacity must be a number.' })
      .refine((v) => (CAPACITY_SERIES_T as readonly number[]).includes(v), { message: `Capacity must be a standard value: ${CAPACITY_SERIES_T.join(', ')} t.` }),
    dutyGroup: num('Crane group', '', LIMITS.dutyGroup),
    hoistGroup: enumField('Hoist group', MECH_GROUPS),
    travelGroup: enumField('Bridge travel group', MECH_GROUPS),
    // --- geometry ---
    spanM: num('Span', 'm', LIMITS.spanM),
    liftHeightM: num('Lift height', 'm', LIMITS.liftHeightM),
    // --- hoist and trolley ---
    lowHeadroomHoist: z.boolean({ required_error: 'Low-headroom option is required.', invalid_type_error: 'Low-headroom option must be true or false.' }),
    trolleyPositionPct: num('Trolley position', '%', LIMITS.trolleyPositionPct),
    hoistSpeedFastMpm: num('Hoisting speed', 'm/min', LIMITS.hoistSpeedFastMpm),
    hoistSpeedSlowMpm: optNum('Slow hoisting speed', 'm/min', LIMITS.hoistSpeedSlowMpm),
    traverseSpeedMpm: num('Traversing speed', 'm/min', LIMITS.traverseSpeedMpm),
    traverseDrive: enumField('Traversing drive', DRIVE_TYPES),
    travelSpeedMpm: num('Travelling speed', 'm/min', LIMITS.travelSpeedMpm),
    travelDrive: enumField('Travelling drive', DRIVE_TYPES),
    trolleyWeightT: optNum('Trolley weight', 't', LIMITS.trolleyWeightT),
    craneWeightT: optNum('Crane weight', 't', LIMITS.craneWeightT),
    // --- electrical ---
    supplyVoltageV: num('Supply voltage', 'V', LIMITS.supplyVoltageV),
    controlVoltageV: optNum('Control voltage', 'V', LIMITS.controlVoltageV),
    supplyFrequencyHz: z.union([z.literal(50), z.literal(60)], { errorMap: () => ({ message: 'Supply frequency must be 50 or 60 Hz.' }) }),
    supplyPowerKw: optNum('Supply power', 'kW', LIMITS.supplyPowerKw),
    // --- runway and building ---
    railType: enumField('Rail type', RAIL_TYPES),
    wallClearanceMm: num('Wall clearance', 'mm', LIMITS.wallClearanceMm),
    hookApproachLeftMm: optNum('Hook approach (left)', 'mm', LIMITS.hookApproachMm),
    hookApproachRightMm: optNum('Hook approach (right)', 'mm', LIMITS.hookApproachMm),
    railHeightAboveFloorMm: optNum('Rail height above floor', 'mm', LIMITS.railHeightAboveFloorMm),
    pendantHeightMm: num('Pendant height above floor', 'mm', LIMITS.pendantHeightMm),
    // --- sheet and title block ---
    endStopNote: z.boolean({ required_error: 'End-stop note option is required.', invalid_type_error: 'End-stop note option must be true or false.' }),
    paintColour: textField('Bridge paint', 30),
    drawingNo: textField('Drawing number', 30),
    customer: textField('Customer', 60),
    status: enumField('Status', SHEET_STATUSES),
  })
  .strict();

export type CraneInputs = z.infer<typeof craneInputsSchema>;

/** The company sample drawing (10 t / 25 m single girder): the default and the acceptance-test preset. */
export const DEFAULT_INPUTS: CraneInputs = {
  craneType: 'single-girder',
  capacityT: 10,
  dutyGroup: 5,
  hoistGroup: 'M5',
  travelGroup: 'M5',
  spanM: 25,
  liftHeightM: 7.9,
  lowHeadroomHoist: true,
  trolleyPositionPct: 50,
  hoistSpeedFastMpm: 6,
  hoistSpeedSlowMpm: 1,
  traverseSpeedMpm: 20,
  traverseDrive: 'stepless',
  travelSpeedMpm: 32,
  travelDrive: 'stepless',
  trolleyWeightT: 0.68,
  craneWeightT: 8.9,
  supplyVoltageV: 380,
  controlVoltageV: 48,
  supplyFrequencyHz: 50,
  supplyPowerKw: 14.3,
  railType: 'F50x30',
  wallClearanceMm: 235,
  hookApproachLeftMm: 920,
  hookApproachRightMm: 1150,
  railHeightAboveFloorMm: 8321,
  pendantHeightMm: 1000,
  endStopNote: true,
  paintColour: 'E120 / RAL 1028',
  drawingNo: 'MCC-GA-0001',
  customer: '',
  status: 'preliminary',
};

export interface Preset {
  id: string;
  label: string;
  description: string;
  inputs: CraneInputs;
}

/** Inputs for a smaller crane where the sample's building and electrical details do not apply. */
const generic = (o: Partial<CraneInputs>): CraneInputs => ({
  ...DEFAULT_INPUTS,
  hoistSpeedSlowMpm: 0.8,
  trolleyWeightT: null,
  craneWeightT: null,
  supplyPowerKw: null,
  controlVoltageV: 48,
  hookApproachLeftMm: null,
  hookApproachRightMm: null,
  railHeightAboveFloorMm: null,
  drawingNo: '',
  ...o,
});

export const PRESETS: Preset[] = [
  { id: 'reference-10t', label: 'Reference sheet (10 t / 25 m)', description: 'Reproduces the company sample drawing: single girder, low-headroom hoist, FEM A5, 7.9 m lift.', inputs: { ...DEFAULT_INPUTS } },
  { id: 'workshop-5t', label: '5 t × 15 m workshop crane', description: 'Light bay crane for a fabrication shop. Weights and power left to be confirmed.', inputs: generic({ capacityT: 5, dutyGroup: 4, hoistGroup: 'M4', travelGroup: 'M4', spanM: 15, liftHeightM: 6.3, lowHeadroomHoist: false, railType: 'auto', traverseDrive: 'two-speed', travelDrive: 'two-speed', traverseSpeedMpm: 20, travelSpeedMpm: 40 }) },
  { id: 'store-3t', label: '3.2 t × 9 m light crane', description: 'Small low-duty crane, standard rail chosen automatically.', inputs: generic({ capacityT: 3.2, dutyGroup: 3, hoistGroup: 'M4', travelGroup: 'M3', spanM: 9, liftHeightM: 5, lowHeadroomHoist: false, railType: 'auto', traverseDrive: 'single-speed', travelDrive: 'single-speed', traverseSpeedMpm: 20, travelSpeedMpm: 20 }) },
  { id: 'heavy-20t', label: '20 t × 18 m heavy single girder', description: 'Top of the single-girder range. Shows the "consider double girder" hint.', inputs: generic({ capacityT: 20, dutyGroup: 6, hoistGroup: 'M6', travelGroup: 'M5', spanM: 18, liftHeightM: 9, lowHeadroomHoist: false, railType: 'auto', hoistSpeedFastMpm: 4, hoistSpeedSlowMpm: 0.7 }) },
];

/**
 * Upgrade stored inputs to the current shape. v1 (schemaVersion 1) held only eight fields and allowed
 * double girders, which are no longer built: those fail validation with a clear message instead of being rewritten.
 */
export function migrateInputs(raw: unknown, from: number): unknown {
  if (from >= SCHEMA_VERSION || typeof raw !== 'object' || raw === null) return raw;
  const v1 = raw as Record<string, unknown>;
  return { ...DEFAULT_INPUTS, drawingNo: '', trolleyWeightT: null, craneWeightT: null, supplyPowerKw: null, hookApproachLeftMm: null, hookApproachRightMm: null, railHeightAboveFloorMm: null, ...v1 };
}

export const designNameSchema = z
  .string({ required_error: 'Name is required.', invalid_type_error: 'Name must be text.' })
  .transform(cleanSingleLine)
  .refine((s) => s.length >= 1, 'Name cannot be empty.')
  .refine((s) => s.length <= NAME_MAX, `Name must be at most ${NAME_MAX} characters.`);

export const designNotesSchema = z
  .string({ invalid_type_error: 'Notes must be text.' })
  .transform(cleanMultiLine)
  .refine((s) => s.length <= NOTES_MAX, `Notes must be at most ${NOTES_MAX} characters.`);

export const designCreateSchema = z.object({ name: designNameSchema, notes: designNotesSchema.default(''), inputs: craneInputsSchema }).strict();
export type DesignCreate = z.infer<typeof designCreateSchema>;

/** `expectedVersion` is the version the client last saw (optimistic concurrency); saving creates version expectedVersion + 1. */
export const designUpdateSchema = z
  .object({
    name: designNameSchema,
    notes: designNotesSchema.default(''),
    inputs: craneInputsSchema,
    expectedVersion: z
      .number({ required_error: 'expectedVersion is required (send the version you last loaded).', invalid_type_error: 'expectedVersion must be a number.' })
      .int('expectedVersion must be a whole number.')
      .min(1, 'expectedVersion must be at least 1.'),
    note: z.string().transform(cleanSingleLine).refine((s) => s.length <= 140, 'Version note must be at most 140 characters.').optional(),
  })
  .strict();
export type DesignUpdate = z.infer<typeof designUpdateSchema>;

export const renderRequestSchema = z.object({ inputs: craneInputsSchema }).strict();

export const exportRequestSchema = z
  .object({ inputs: craneInputsSchema, name: designNameSchema.default('Untitled crane'), version: z.number().int().min(1).max(100000).default(1) })
  .strict();

/** Tier 0 "Describe your crane" request. */
export const parseRequestSchema = z
  .object({
    text: z.string({ required_error: 'Describe the crane in a sentence.', invalid_type_error: 'Description must be text.' }).transform(cleanSingleLine).refine((s) => s.length >= 1, 'Describe the crane in a sentence.').refine((s) => s.length <= 500, 'Keep the description under 500 characters.'),
  })
  .strict();

export const registerSchema = z
  .object({
    email: z.string({ required_error: 'Email is required.', invalid_type_error: 'Email must be text.' }).trim().toLowerCase().email('Enter a valid email address.').max(254, 'Email is too long.'),
    password: z.string({ required_error: 'Password is required.', invalid_type_error: 'Password must be text.' }).min(8, 'Password must be at least 8 characters.').max(72, 'Password must be at most 72 characters.'),
    displayName: z.string({ invalid_type_error: 'Display name must be text.' }).transform(cleanSingleLine).refine((s) => s.length <= 60, 'Display name must be at most 60 characters.').optional(),
  })
  .strict();

export const loginSchema = z
  .object({
    email: z.string({ required_error: 'Email is required.' }).trim().toLowerCase().max(254),
    password: z.string({ required_error: 'Password is required.' }).min(1, 'Password is required.').max(72),
  })
  .strict();

export const listQuerySchema = z
  .object({
    q: z.string().max(100).optional(),
    sort: z.enum(['updatedAt', 'createdAt', 'name', 'capacityT', 'spanM']).default('updatedAt'),
    order: z.enum(['asc', 'desc']).default('desc'),
    page: z.coerce.number().int().min(1).max(10000).default(1),
    pageSize: z.coerce.number().int().min(1).max(50).default(12),
  })
  .strict();

/** Convert a Zod error into path-addressed issues. */
export function zodToIssues(error: z.ZodError): Issue[] {
  const out: Issue[] = [];
  for (const i of error.issues) {
    if (i.code === 'unrecognized_keys') {
      for (const key of i.keys) {
        out.push({ path: [...i.path, key].join('.'), severity: 'error', code: 'unknown_field', message: `Unknown field "${key}".`, hint: 'Remove it; only documented fields are accepted.' });
      }
      continue;
    }
    out.push({ path: i.path.join('.'), severity: 'error', code: i.code, message: i.message });
  }
  return out;
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: Issue[] };

export function parseInputs(raw: unknown): ParseResult<CraneInputs> {
  const r = craneInputsSchema.safeParse(raw);
  return r.success ? { ok: true, value: r.data } : { ok: false, issues: zodToIssues(r.error) };
}

export { SCHEMA_VERSION };
