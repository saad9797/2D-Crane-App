import { createHash } from 'node:crypto';
import DxfParser from 'dxf-parser';
import { describe, expect, it } from 'vitest';
import {
  CAPACITY_SERIES_T,
  CONFIG,
  DEFAULT_INPUTS,
  GRAVITY,
  PRESETS,
  analyze,
  boxesOverlap,
  buildScene,
  checkModel,
  craneInputsSchema,
  deriveModel,
  escapeXml,
  evaluateDesign,
  migrateInputs,
  parseDescription,
  parseInputs,
  pointLoadDeflection,
  primBox,
  requiredInertia,
  sceneToDxf,
  sceneToSvg,
  technicalRows,
  textBox,
  type CraneInputs,
  type CraneModel,
  type Prim,
  type TextPrim,
} from './index';

const META = { name: 'Test design', revision: 1, date: '2026-11-24' };
const withIn = (o: Partial<CraneInputs> = {}): CraneInputs => ({ ...DEFAULT_INPUTS, ...o });
const model = (o: Partial<CraneInputs> = {}): CraneModel => {
  const a = analyze(withIn(o));
  if (!a.ok || !a.model) throw new Error(`invalid test inputs: ${JSON.stringify(a.issues)}`);
  return a.model;
};
const paths = (raw: unknown, severity?: 'error' | 'warning'): string[] => analyze(raw).issues.filter((i) => !severity || i.severity === severity).map((i) => i.path);
const texts = (m: CraneModel): string[] => buildScene(m, META).prims.filter((p): p is TextPrim => p.t === 'text').map((p) => p.text);

describe('input schema: boundaries and types', () => {
  it('accepts the defaults and every preset', () => {
    expect(analyze(DEFAULT_INPUTS).ok).toBe(true);
    for (const p of PRESETS) expect(analyze(p.inputs).ok, p.id).toBe(true);
  });

  it.each([
    ['spanM', 4.9], ['spanM', 31.6], ['spanM', 0], ['spanM', -5], ['spanM', 12.345],
    ['liftHeightM', 1.9], ['liftHeightM', 30.1], ['dutyGroup', 0], ['dutyGroup', 9], ['dutyGroup', 4.5],
    ['trolleyPositionPct', -1], ['trolleyPositionPct', 101], ['capacityT', 7], ['capacityT', 0], ['capacityT', 100],
    ['hoistSpeedFastMpm', 0], ['traverseSpeedMpm', 61], ['travelSpeedMpm', 0.5], ['supplyVoltageV', 99], ['supplyFrequencyHz', 55],
    ['wallClearanceMm', 99], ['wallClearanceMm', 2001], ['hookApproachLeftMm', 299], ['railHeightAboveFloorMm', 1999], ['pendantHeightMm', 480],
    ['trolleyWeightT', 0.01], ['craneWeightT', 201], ['supplyPowerKw', 0],
  ])('rejects %s = %s', (field, value) => {
    const r = parseInputs({ ...DEFAULT_INPUTS, [field]: value });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.path)).toContain(field);
  });

  it.each([
    ['spanM', 5], ['spanM', 31.5], ['liftHeightM', 2], ['liftHeightM', 30], ['dutyGroup', 1], ['dutyGroup', 8], ['trolleyPositionPct', 0], ['trolleyPositionPct', 100],
    ['wallClearanceMm', 100], ['pendantHeightMm', 2500], ['supplyFrequencyHz', 60], ['trolleyWeightT', null], ['craneWeightT', null], ['supplyPowerKw', null], ['hookApproachLeftMm', null], ['railHeightAboveFloorMm', null],
  ])('accepts boundary %s = %s', (field, value) => {
    expect(parseInputs({ ...DEFAULT_INPUTS, [field]: value }).ok).toBe(true);
  });

  it('accepts only the preferred capacity series', () => {
    for (const c of CAPACITY_SERIES_T) expect(craneInputsSchema.shape.capacityT.safeParse(c).success).toBe(true);
    expect(craneInputsSchema.shape.capacityT.safeParse(7.5).success).toBe(false);
  });

  it('rejects wrong types: numeric strings, NaN, Infinity, null where not allowed, booleans', () => {
    for (const bad of ['18', NaN, Infinity, -Infinity, null, true, {}, []]) expect(paths({ ...DEFAULT_INPUTS, spanM: bad })).toContain('spanM');
    for (const bad of ['10', NaN, {}]) expect(paths({ ...DEFAULT_INPUTS, trolleyWeightT: bad })).toContain('trolleyWeightT');
    expect(paths({ ...DEFAULT_INPUTS, lowHeadroomHoist: 'yes' })).toContain('lowHeadroomHoist');
    expect(paths({ ...DEFAULT_INPUTS, craneType: 'double-girder' })).toContain('craneType');
    expect(paths({ ...DEFAULT_INPUTS, hoistGroup: 'M9' })).toContain('hoistGroup');
    expect(paths({ ...DEFAULT_INPUTS, status: 'final' })).toContain('status');
    expect(paths({ ...DEFAULT_INPUTS, travelDrive: 'turbo' })).toContain('travelDrive');
  });

  it('cleans and limits text fields', () => {
    const r = parseInputs({ ...DEFAULT_INPUTS, customer: '  Acme\u0000   Ltd  ', drawingNo: 'X'.repeat(31) });
    expect(r.ok).toBe(false);
    const ok = parseInputs({ ...DEFAULT_INPUTS, customer: '  <b>Acme</b>\u0000   Ltd  ' });
    expect(ok.ok && ok.value.customer).toBe('<b>Acme</b> Ltd');
  });

  it('reports missing and unknown fields by path', () => {
    const { spanM: _omit, ...rest } = DEFAULT_INPUTS;
    expect(paths(rest)).toContain('spanM');
    const unknown = analyze({ ...DEFAULT_INPUTS, hacker: 1 });
    expect(unknown.ok).toBe(false);
    expect(unknown.issues.find((i) => i.path === 'hacker')?.code).toBe('unknown_field');
    expect(analyze(null).ok).toBe(false);
    expect(analyze('x').ok).toBe(false);
  });

  it('migrates v1 inputs by filling new fields and leaves double girders to fail validation', () => {
    const v1 = { craneType: 'single-girder', capacityT: 5, dutyGroup: 4, spanM: 15, liftHeightM: 6.3, trolleyPositionPct: 50, lowHeadroomHoist: false, railType: 'auto' };
    expect(analyze(migrateInputs(v1, 1)).ok).toBe(true);
    expect(analyze(migrateInputs({ ...v1, craneType: 'double-girder' }, 1)).issues[0]?.path).toBe('craneType');
    expect(migrateInputs(v1, 2)).toBe(v1);
  });
});

describe('cross-field rules (errors block, warnings do not)', () => {
  it('capacity above 20 t is an error with a fix hint', () => {
    const a = analyze(withIn({ capacityT: 25 }));
    expect(a.ok).toBe(false);
    expect(a.issues.find((i) => i.code === 'single_capacity_max')?.path).toBe('capacityT');
  });
  it('slow hoisting speed must be lower than the fast speed', () => {
    expect(paths(withIn({ hoistSpeedSlowMpm: 6 }), 'error')).toEqual(['hoistSpeedSlowMpm']);
    expect(analyze(withIn({ hoistSpeedSlowMpm: null })).ok).toBe(true);
  });
  it('trolley cannot weigh as much as the crane', () => {
    expect(paths(withIn({ trolleyWeightT: 9, craneWeightT: 8.9 }), 'error')).toEqual(['trolleyWeightT']);
  });
  it('a rail too low for the lift is an error; empty uses the minimum', () => {
    const a = analyze(withIn({ railHeightAboveFloorMm: 8000 }));
    expect(a.ok).toBe(false);
    expect(a.issues.find((i) => i.code === 'rail_too_low_for_lift')?.hint).toMatch(/Raise the rail/);
    const m = model({ railHeightAboveFloorMm: null });
    expect(m.railHeightAboveFloor).toBe(m.minRailHeightAboveFloor);
    // a given rail height fixes the hook position: the sample's 8321 with a 7900 lift leaves 421 mm (info, not an error)
    const ref = analyze(DEFAULT_INPUTS);
    expect(ref.ok).toBe(true);
    expect(ref.model?.hookHighZ).toBe(-421);
    expect(ref.issues.map((i) => i.severity)).toEqual(['info']);
  });
  it('warnings stay valid: heavy duty, long lift, short span, high control voltage', () => {
    const a = analyze(withIn({ dutyGroup: 7, liftHeightM: 20, spanM: 6, supplyVoltageV: 220, controlVoltageV: 230, railHeightAboveFloorMm: null }));
    expect(a.ok).toBe(true);
    expect(a.issues.map((i) => i.code).sort()).toEqual(['control_voltage_high', 'single_duty_heavy', 'single_lift_high', 'span_short']);
  });
  it('model-level checks flag too little hook travel and over-heavy wheels (defensive: unreachable from valid inputs)', () => {
    const m = model();
    expect(checkModel({ ...m, usableTravel: 500 }).find((i) => i.code === 'span_too_short_for_hoist')).toMatchObject({ severity: 'error', path: 'spanM' });
    expect(checkModel({ ...m, wheelLoadKN: 900 }).find((i) => i.code === 'wheel_load_too_high')?.severity).toBe('error');
    expect(checkModel(m).filter((i) => i.severity !== 'info')).toEqual([]);
  });
  it('a lighter rail than needed warns; auto never does', () => {
    expect(analyze(withIn({ railType: 'auto' })).issues.filter((i) => i.code === 'rail_undersized')).toHaveLength(0);
    expect(analyze(withIn({ capacityT: 20, spanM: 28, railType: 'F50x30', railHeightAboveFloorMm: null })).issues.find((i) => i.code === 'rail_undersized')?.path).toBe('railType');
  });
  it('errors suppress the model; warnings keep it', () => {
    expect(analyze(withIn({ spanM: 1 })).model).toBeUndefined();
    expect(analyze(withIn({ dutyGroup: 8 })).model).toBeDefined();
  });
});

describe('ACCEPTANCE: the reference preset reproduces the company sample', () => {
  const m = model();
  const rows = Object.fromEntries(technicalRows(m).map((r) => [r.label, r.value]));

  it('carries the sample headline data in the technical-data table', () => {
    expect(rows).toMatchObject({
      LOAD: '10 t', SPAN: '25 m', 'LIFTING HEIGHT': '7.9 m', 'HOISTING SPEED': '6/1 m/min 2-SPEED', 'TRAVERSING SPEED': '0-20 m/min STEPLESS', 'TRAVELLING SPEED': '0-32 m/min STEPLESS',
      'WEIGHT OF TROLLEY': '0.68 t', 'WEIGHT OF CRANE': '8.9 t', 'POWER SUPPLY': '380V/48V/50Hz', 'CRANE GROUP': 'FEM A5', 'HOIST GROUP': 'M5 (FEM 2m)', 'BRIDGE TRAVEL GROUP': 'M5 (FEM 2m)', 'SUPPLY POWER': '14.3 kW', 'BRIDGE PAINT': 'E120 / RAL 1028',
    });
  });
  it('is the default and the first preset', () => {
    expect(PRESETS[0]!.inputs).toEqual(DEFAULT_INPUTS);
    expect(PRESETS[0]!.label).toMatch(/Reference sheet \(10 t \/ 25 m\)/);
  });
  it('overall length is span + 270 (sample 25270), wheel Ø250, rail flat 50x30', () => {
    expect(m.overallLength).toBe(25270);
    expect(m.wheelDia).toBe(250);
    expect(m.rail.section).toBe('F50x30');
  });
  it('wheelbase and overall width are within 6 % of the sample (3800 / 4310)', () => {
    expect(Math.abs(m.wheelbase - 3800) / 3800).toBeLessThan(0.06);
    expect(Math.abs(m.overallWidth - 4310) / 4310).toBeLessThan(0.06);
  });
  it('F6 wheel load is within 10 % of the printed 74.8 kN (plausibility only; no constant was tuned to it)', () => {
    expect(Math.abs(m.wheelLoadKN - 74.8) / 74.8).toBeLessThan(0.1);
  });
  it('the "consider double girder" hint does not fire for the reference crane, and fires at 20 t', () => {
    expect(evaluateDesign(m).find((c) => c.id === 'consider-double')?.status).toBe('pass');
    expect(evaluateDesign(model({ capacityT: 20, railHeightAboveFloorMm: null })).find((c) => c.id === 'consider-double')?.status).toBe('warn');
    expect(evaluateDesign(model({ spanM: 31.5, capacityT: 5, railHeightAboveFloorMm: null })).find((c) => c.id === 'consider-double')?.status).toBe('warn');
  });
  it('the sheet carries the sample kinds of views, dimensions, notes and tables', () => {
    const t = texts(m);
    const has = (s: string | RegExp): boolean => t.some((x) => (typeof s === 'string' ? x === s : s.test(x)));
    for (const s of ['25000', 'Min.235', 'Min.920', 'Min.1150', '7900', '8321', '1000', '10t', 'A', 'Floor ±0', 'MAX. STATIC WHEEL LOAD', 'TECHNICAL DATA', 'PRELIMINARY DRAWING / OFFER ONLY', 'GENERAL NOTES'] as const) expect(has(s), s).toBe(true);
    expect(has(/^FRONT ELEVATION {3}1:\d+$/)).toBe(true);
    expect(has(/^PLAN {3}1:\d+$/)).toBe(true);
    expect(has(/^SECTION A-A {3}1:\d+$/)).toBe(true);
    expect(has(/^25270\*$/)).toBe(true);
    expect(has('2. TOLERANCES ACC. TO ISO/FEM STANDARD.')).toBe(true);
    expect(has('3. CRANE END STOP SUPPLIED BY CUSTOMER.')).toBe(true);
    expect(has(/FOR FABRICATION/)).toBe(true);
  });
  it('grid marks 1-6 and A-H are on the sheet', () => {
    const grid = buildScene(m, META).prims.filter((p): p is TextPrim => p.t === 'text' && p.layer === 'GRID').map((p) => p.text);
    for (const c of ['1', '2', '3', '4', '5', '6', 'A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']) expect(grid).toContain(c);
  });
  it('optional values left empty print TBC, never an invented number', () => {
    const r = Object.fromEntries(technicalRows(model({ trolleyWeightT: null, craneWeightT: null, supplyPowerKw: null, railHeightAboveFloorMm: null })).map((x) => [x.label, x.value]));
    expect(r['WEIGHT OF TROLLEY']).toBe('TBC');
    expect(r['WEIGHT OF CRANE']).toBe('TBC');
    expect(r['SUPPLY POWER']).toBe('TBC');
  });
});

describe('design checks (F1-F11 subset)', () => {
  it('golden F4: 5 t, 20 m, P = 5.5 t -> I_req ≈ 2.0e-3 m⁴', () => {
    expect(requiredInertia(5.5 * 1000 * GRAVITY, 20)).toBeCloseTo(2.0e-3, 4);
  });
  it('F1 and F4 are consistent: a girder with exactly I_req deflects exactly L/888', () => {
    const P = 54_000;
    const I = requiredInertia(P, 18);
    expect(pointLoadDeflection(P, 18, I)).toBeCloseTo(18 / CONFIG.deflectionDivisor, 9);
  });
  it('every check has id, status, basis, badge, source with a URL, assumptions and a why', () => {
    for (const c of evaluateDesign(model())) {
      expect(c.id).toBeTruthy();
      expect(['pass', 'warn', 'fail', 'info']).toContain(c.status);
      expect(['Standard', 'Rule of thumb', 'Estimate', 'Input']).toContain(c.badge);
      expect(c.source.url).toMatch(/^https:\/\//);
      expect(c.assumptions.length).toBeGreaterThan(0);
      expect(c.why.length).toBeGreaterThan(20);
      expect(c.label + c.basis + c.why).not.toMatch(/certified design\b(?!\.)|\bcompliant\b/i);
    }
  });
  it('never gives a green tick to what it did not check (stiffness, duty, camber, deflection are info)', () => {
    const byId = Object.fromEntries(evaluateDesign(model()).map((c) => [c.id, c.status]));
    expect(byId).toMatchObject({ 'required-stiffness': 'info', duty: 'info', camber: 'info', 'deflection-limit': 'info', wheelbase: 'pass' });
  });
  it('states when the trolley mass is assumed', () => {
    const c = evaluateDesign(model({ trolleyWeightT: null, craneWeightT: null, railHeightAboveFloorMm: null })).find((x) => x.id === 'required-stiffness');
    expect(c?.assumptions.join(' ')).toMatch(/assumed 10 % of capacity/);
  });
});

describe('Tier 0 "Describe your crane" parser', () => {
  it('reads the documented example without assuming anything', () => {
    const r = parseDescription('10 tonne crane, 25 m span, 7.9 m lift, FEM A5');
    expect(r.fields).toMatchObject({ capacityT: 10, spanM: 25, liftHeightM: 7.9, dutyGroup: 5 });
    expect(r.assumed).toEqual([]);
    expect(r.message).toMatch(/4 fields filled\. Please review/);
  });
  it('flags guesses as assumed', () => {
    const r = parseDescription('heavy use 7 tonne crane 24 m');
    expect(r.fields).toMatchObject({ capacityT: 6.3, spanM: 24, dutyGroup: 6 });
    expect(r.assumed.map((a) => a.field).sort()).toEqual(['capacityT', 'dutyGroup', 'spanM']);
    expect(r.assumed.find((a) => a.field === 'dutyGroup')?.reason).toMatch(/assumption, not a standard/);
  });
  it('reads electrical, groups and options', () => {
    const r = parseDescription('low headroom, 380 V 50 Hz, hoist group M5, travel group M4, hoisting speed 8');
    expect(r.fields).toMatchObject({ lowHeadroomHoist: true, supplyVoltageV: 380, supplyFrequencyHz: 50, hoistGroup: 'M5', travelGroup: 'M4', hoistSpeedFastMpm: 8 });
  });
  it('rejects out-of-range values instead of passing them on', () => {
    const r = parseDescription('1000 tonne crane, 99 m span');
    expect(r.fields).toEqual({});
    expect(r.rejected.map((x) => x.field).sort()).toEqual(['capacityT', 'spanM']);
  });
  it('recognises nothing in nonsense and never throws on hostile text', () => {
    for (const s of ['', 'hello', '<script>alert(1)</script>', "'; DROP TABLE Design; --", '9'.repeat(5000), '\u0000‮', 'A9 M9 t m span lift', '-5 t', '1e9 m span']) {
      const r = parseDescription(s);
      expect(analyze({ ...DEFAULT_INPUTS, ...r.fields }).issues.filter((i) => i.code === 'invalid_type' || i.severity === 'error' && Object.keys(r.fields).includes(i.path))).toEqual([]);
    }
    expect(parseDescription('hello').message).toMatch(/Nothing recognised/);
  });
  it('whatever it returns satisfies the real schema field by field (fuzz)', () => {
    let seed = 42;
    const rnd = (): number => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
    const words = ['t', 'tonne', 'm', 'span', 'lift', 'FEM', 'A5', 'A9', 'M5', 'hoist group', 'heavy use', 'light', '380 V', '50 Hz', 'low headroom', '12', '7.9', '25', '0', '-3', '1e3'];
    for (let n = 0; n < 300; n++) {
      const s = Array.from({ length: 1 + Math.floor(rnd() * 8) }, () => words[Math.floor(rnd() * words.length)]).join(' ');
      const r = parseDescription(s);
      for (const [k, v] of Object.entries(r.fields)) {
        const shape = (craneInputsSchema.shape as unknown as Record<string, { safeParse: (x: unknown) => { success: boolean } }>)[k];
        expect(shape?.safeParse(v).success, `${s} -> ${k}`).toBe(true);
      }
    }
  });
});

describe('model: rules hold over the whole input grid', () => {
  const grid: CraneInputs[] = [];
  for (const capacityT of CAPACITY_SERIES_T.filter((c) => c <= 20))
    for (const spanM of [5, 7.5, 12, 18, 25, 31.5])
      for (const dutyGroup of [1, 5, 8])
        for (const liftHeightM of [2, 12, 30])
          for (const lowHeadroomHoist of [false, true]) grid.push(withIn({ capacityT, spanM, dutyGroup, liftHeightM, lowHeadroomHoist, railHeightAboveFloorMm: null, hookApproachLeftMm: null, hookApproachRightMm: null, railType: 'auto' }));
  const valid = grid.map((g) => analyze(g)).filter((a) => a.ok && a.model).map((a) => a.model as CraneModel);

  it('covers a meaningful grid', () => expect(valid.length).toBeGreaterThan(400));
  it('wheelbase never drops below the CMAA 74 minimum of span/8 (F-03)', () => {
    for (const m of valid) expect(m.wheelbase).toBeGreaterThanOrEqual(m.spanMm / 8);
  });
  it('dimensions add up', () => {
    for (const m of valid) {
      expect(m.overallLength).toBe(m.spanMm + 2 * m.endOverhang);
      expect(-m.hookLowZ).toBe(-m.hookHighZ + m.liftMm);
      expect(m.usableTravel).toBe(m.spanMm - m.hookApproachL - m.hookApproachR);
      expect(m.buildingWidth).toBe(m.spanMm + 2 * m.wallClearance);
      expect(m.girderTopZ - m.girderBottomZ).toBe(m.girderDepth);
      expect(m.hookLowZ).toBe(m.hookHighZ - m.liftMm);
    }
  });
  it('nothing is negative, non-finite or inverted', () => {
    for (const m of valid) {
      for (const d of m.dims) {
        expect(Number.isFinite(d.value), d.key).toBe(true);
        expect(d.value, d.key).toBeGreaterThan(0);
      }
      expect(m.usableTravel).toBeGreaterThanOrEqual(1000);
      expect(m.hookHighZ).toBeLessThan(m.girderBottomZ);
      expect(m.trolleyX).toBeGreaterThanOrEqual(m.hookApproachL);
      expect(m.trolleyX).toBeLessThanOrEqual(m.spanMm - m.hookApproachR);
      expect(m.girderDepth).toBeLessThan(m.spanMm);
    }
  });
  it('only standard wheel sizes and known rails are produced', () => {
    for (const m of valid) {
      expect([160, 200, 250, 315, 400, 500]).toContain(m.wheelDia);
      expect(['F50x30', 'A45', 'A55', 'A65', 'A75', 'A100']).toContain(m.rail.section);
    }
  });
  it('is deterministic and monotonic in span', () => {
    const a = model({ spanM: 12, railHeightAboveFloorMm: null, craneWeightT: null });
    const b = model({ spanM: 24, railHeightAboveFloorMm: null, craneWeightT: null });
    expect(deriveModel(a.inputs)).toEqual(a);
    expect(b.girderDepth).toBeGreaterThanOrEqual(a.girderDepth);
    expect(b.craneWeightT).toBeGreaterThan(a.craneWeightT);
    expect(b.wheelbase).toBeGreaterThan(a.wheelbase);
  });
  it('every dimension has a formula, working, source and status; inputs are labelled as inputs', () => {
    const dims = model().dims;
    for (const d of dims) {
      expect(d.formula.length).toBeGreaterThan(0);
      expect(d.working.length).toBeGreaterThan(0);
      expect(d.source.length).toBeGreaterThan(0);
      expect(['input', 'standard', 'estimate']).toContain(d.status);
    }
    const inputs = dims.filter((d) => d.status === 'input').map((d) => d.key);
    expect(inputs).toEqual(expect.arrayContaining(['span', 'liftHeight', 'wallClearance', 'pendantHeight', 'hookApproachL', 'hookApproachR', 'railHeight', 'trolleyWeight', 'craneWeight']));
  });
});

const sceneCases: [string, CraneInputs][] = [
  ...PRESETS.map((p) => [p.id, p.inputs] as [string, CraneInputs]),
  ['min', withIn({ capacityT: 1, spanM: 5, liftHeightM: 2, dutyGroup: 1, railHeightAboveFloorMm: null, hookApproachLeftMm: null, hookApproachRightMm: null, trolleyWeightT: null, craneWeightT: null, supplyPowerKw: null })],
  ['max', withIn({ capacityT: 20, spanM: 31.5, liftHeightM: 18, dutyGroup: 3, railHeightAboveFloorMm: null, status: 'issued', customer: 'A very long customer name Ltd (Pty) incl. subsidiaries', drawingNo: 'MCC-GA-123456789-REV-X' })],
  ['short-tall', withIn({ capacityT: 5, spanM: 5, liftHeightM: 30, railHeightAboveFloorMm: null, hookApproachLeftMm: null, hookApproachRightMm: null })],
  ['long-low', withIn({ capacityT: 16, spanM: 31.5, liftHeightM: 2, railHeightAboveFloorMm: null, hookApproachLeftMm: null, hookApproachRightMm: null })],
  ['high-rail', withIn({ railHeightAboveFloorMm: 12000 })],
  ['trolley-left', withIn({ trolleyPositionPct: 0 })],
  ['trolley-right', withIn({ trolleyPositionPct: 100 })],
  ['no-end-stop', withIn({ endStopNote: false, status: 'offer' })],
];

describe.each(sceneCases)('drawing linter: %s', (_id, inputs) => {
  const m = model(inputs);
  const scene = buildScene(m, META);
  const FRAME = { x1: 20, y1: 10, x2: 410, y2: 287 };
  const content = scene.prims.filter((p) => !(p.t === 'rect' && p.w >= 390 && p.layer === 'BORDER') && p.layer !== 'GRID');

  it('is finite and every primitive sits inside the frame', () => {
    for (const p of content) {
      const b = primBox(p);
      for (const v of [b.x1, b.y1, b.x2, b.y2]) expect(Number.isFinite(v)).toBe(true);
      expect(b.x1).toBeGreaterThanOrEqual(FRAME.x1 - 0.01);
      expect(b.y1).toBeGreaterThanOrEqual(FRAME.y1 - 0.01);
      expect(b.x2).toBeLessThanOrEqual(FRAME.x2 + 0.01);
      expect(b.y2).toBeLessThanOrEqual(FRAME.y2 + 0.01);
    }
  });

  it('views do not overlap each other, the title block, the technical-data table, the notes or the stamp', () => {
    const [front, plan, end] = ['front', 'plan', 'end'].map((id) => scene.views.find((v) => v.id === id)!);
    expect(boxesOverlap(front!.box, plan!.box)).toBe(false);
    expect(boxesOverlap(front!.box, end!.box)).toBe(false);
    expect(boxesOverlap(plan!.box, end!.box)).toBe(false);
    const reserved = [
      { name: 'title block', box: { x1: 232, y1: 231, x2: 410, y2: 287 } },
      { name: 'technical data', box: { x1: 288, y1: 158, x2: 392, y2: 229 } },
      { name: 'notes', box: { x1: 24, y1: 254, x2: 228, y2: 287 } },
      { name: 'stamp', box: { x1: 396, y1: 96, x2: 406, y2: 226 } },
    ];
    for (const v of scene.views) for (const r of reserved) expect(boxesOverlap(v.box, r.box), `${v.id} vs ${r.name}`).toBe(false);
  });

  it('has no overlapping text (labels, titles, tables, notes, stamp)', () => {
    const ts = scene.prims.filter((p): p is TextPrim => p.t === 'text');
    for (let i = 0; i < ts.length; i++) {
      for (let j = i + 1; j < ts.length; j++) {
        expect(boxesOverlap(textBox(ts[i]!), textBox(ts[j]!), -0.3), `"${ts[i]!.text}" overlaps "${ts[j]!.text}"`).toBe(false);
      }
    }
  });

  it('prints each dimension value exactly as the model computes it, with * only on estimates', () => {
    const byKey = new Map(m.dims.map((d) => [d.key, d]));
    const printed = scene.prims.filter((p): p is TextPrim => p.t === 'text' && !!p.dimKey && /^(Min\.|Ø)?\d+(\.\d+)?\*?$/.test(p.text));
    expect(printed.length).toBeGreaterThanOrEqual(12);
    for (const t of printed) {
      const d = byKey.get(t.dimKey!)!;
      expect(d, t.dimKey).toBeDefined();
      const num = Number(t.text.replace(/^(Min\.|Ø)/, '').replace('*', ''));
      expect(num, `${t.dimKey}: ${t.text}`).toBe(t.dimKey === 'wheelDia' ? m.wheelDia : t.dimKey === 'hookOffset' ? -m.hookHighZ : Math.round(d.value));
      expect(t.text.endsWith('*'), `${t.dimKey} estimate marker`).toBe(d.status === 'estimate');
    }
  });

  it('every dimension has two arrowheads and a value', () => {
    const arrows = new Map<string, number>();
    for (const p of scene.prims) if (p.t === 'poly' && p.closed && p.dimKey) arrows.set(p.dimKey, (arrows.get(p.dimKey) ?? 0) + 1);
    const labelled = new Set(scene.prims.filter((p): p is TextPrim => p.t === 'text' && !!p.dimKey && /\d/.test(p.text) && p.layer !== 'DIM').map((p) => p.dimKey as string));
    for (const [k, n] of arrows) expect(n, k).toBeGreaterThanOrEqual(2);
    for (const k of labelled) if (!['wheelDia', 'wheelLoad'].includes(k)) expect(arrows.has(k), `${k} has arrowheads`).toBe(true);
  });

  it('prints the scale of each view, the status stamp, notes, estimate legend and not-for-fabrication note', () => {
    const t = scene.prims.filter((p): p is TextPrim => p.t === 'text').map((p) => p.text);
    for (const v of scene.views) expect(t).toContain(`${v.title}   1:${v.scale}`);
    expect(t.some((x) => x.includes('NOT FOR FABRICATION'))).toBe(true);
    expect(t.some((x) => /^1\. DIMENSIONS IN MM\. VALUES MARKED \* ARE ESTIMATES/.test(x))).toBe(true);
    expect(t.some((x) => /\/ NOT FOR|OFFER ONLY|ISSUED/.test(x))).toBe(true);
    expect(t.includes('3. CRANE END STOP SUPPLIED BY CUSTOMER.')).toBe(m.inputs.endStopNote);
  });
});

describe('renderers', () => {
  const m = model();
  const scene = buildScene(m, { ...META, name: '<script>alert(1)</script> & "q"' });

  it('escapes user text in SVG, including inputs printed on the sheet', () => {
    const evil = buildScene(model({ customer: '<img src=x onerror=1>', paintColour: '</text><script>x</script>' }), META);
    const svg = sceneToSvg(evil, { standalone: true });
    expect(svg).not.toContain('<script');
    expect(svg).not.toContain('<img');
    expect(svg).toContain('&lt;img');
    expect(sceneToSvg(scene, { standalone: true })).toContain('&lt;script&gt;');
    expect(escapeXml(`<>&"'`)).toBe('&lt;&gt;&amp;&quot;&#39;');
  });
  it('is deterministic', () => {
    expect(sceneToSvg(buildScene(m, META))).toBe(sceneToSvg(buildScene(m, META)));
    expect(sceneToDxf(buildScene(m, META))).toBe(sceneToDxf(buildScene(m, META)));
  });
  it('DXF parses back: layers, entity counts, extents, text', () => {
    const parsed = new DxfParser().parseSync(sceneToDxf(scene));
    expect(parsed).toBeTruthy();
    const ents = parsed!.entities;
    const count = (t: string): number => ents.filter((e) => e.type === t).length;
    const lines = scene.prims.reduce((n, p: Prim) => (p.t === 'line' ? n + 1 : p.t === 'rect' ? n + 4 : p.t === 'poly' ? n + (p.closed ? p.pts.length : p.pts.length - 1) : n), 0);
    expect(count('LINE')).toBe(lines);
    expect(count('CIRCLE')).toBe(scene.prims.filter((p) => p.t === 'circle').length);
    expect(count('TEXT')).toBe(scene.prims.filter((p) => p.t === 'text').length);
    expect(Object.keys(parsed!.tables.layer.layers)).toEqual(expect.arrayContaining(['OUTLINE', 'DIM', 'DIM_EST', 'CENTRE', 'HIDDEN', 'TEXT', 'BORDER', 'GRID']));
    for (const e of ents) {
      if (e.type === 'LINE') {
        for (const v of (e as unknown as { vertices: { x: number; y: number }[] }).vertices) {
          expect(v.x).toBeGreaterThanOrEqual(-0.01);
          expect(v.x).toBeLessThanOrEqual(420.01);
          expect(v.y).toBeGreaterThanOrEqual(-0.01);
          expect(v.y).toBeLessThanOrEqual(297.01);
        }
      }
    }
    const t = ents.filter((e) => e.type === 'TEXT').map((e) => (e as unknown as { text: string }).text);
    expect(t.some((x) => x.includes('%%c'))).toBe(true);
    expect(t.every((x) => /^[\x20-\x7E]*$/.test(x))).toBe(true);
  });
  it('DXF has the y axis flipped to CAD convention (title block near the bottom)', () => {
    const parsed = new DxfParser().parseSync(sceneToDxf(scene))!;
    const t = parsed.entities.find((e) => e.type === 'TEXT' && (e as unknown as { text: string }).text.includes('GENERAL ARRANGEMENT')) as unknown as { startPoint: { y: number } };
    expect(t.startPoint.y).toBeLessThan(70);
  });
});

describe('snapshots of canonical designs', () => {
  const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
  it.each(PRESETS.filter((p) => ['reference-10t', 'workshop-5t', 'heavy-20t'].includes(p.id)))('$id', (p) => {
    const m = model(p.inputs);
    const scene = buildScene(m, META);
    expect({ dims: m.dims.map((d) => [d.key, d.value, d.status]), scale: scene.sheetScale, views: scene.views.map((v) => [v.id, v.scale]), prims: scene.prims.length, tech: technicalRows(m).map((r) => [r.label, r.value]), svg: sha(sceneToSvg(scene)), dxf: sha(sceneToDxf(scene)) }).toMatchSnapshot();
  });
});
