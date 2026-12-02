import { CONFIG, GRAVITY, RAIL_LOAD_LIMIT_KN } from './constants';
import type { CraneModel } from './model';

/**
 * Design checks: a preliminary sizing aid, NOT a certified design. Deterministic, no model, no network.
 * Each result states its basis, its source, its assumptions and a plain-language "why".
 * Missing data gives "info", never a green tick for something that was not checked.
 */

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'info';
export type CheckBadge = 'Standard' | 'Rule of thumb' | 'Estimate' | 'Input';

export interface CheckResult {
  id: string;
  status: CheckStatus;
  label: string;
  /** Headline value with unit, if any. */
  value: string;
  basis: string;
  badge: CheckBadge;
  source: { name: string; url: string };
  assumptions: string[];
  why: string;
}

export const CHECKS_FOOTER = 'Preliminary sizing aid. Not a certified design. Final engineering by Modern Crane Co.';

const CMAA_GUIDE = { name: 'CMAA buyers guide companion (girder deflection 1/888)', url: 'https://og.mhi.org/downloads/cmaa/buyers-guide-companion.pdf' };
const CMAA_FAQ = { name: 'CMAA 74 §3.6.1 via MHI FAQ (wheelbase ≥ span/8)', url: 'https://og.mhi.org/downloads/industrygroups/cmaa/faqs/most-asked-action-alerts.pdf' };

/** F4: required second moment of area so that the midspan point-load deflection stays within L/divisor. */
export function requiredInertia(pointLoadN: number, spanM: number, divisor: number = CONFIG.deflectionDivisor, youngsPa: number = CONFIG.steelE): number {
  // delta = P L^3 / (48 E I) <= L / divisor  =>  I >= divisor P L^2 / (48 E)
  return (divisor * pointLoadN * spanM ** 2) / (48 * youngsPa);
}

/** F1: midspan deflection of a simply supported girder under a central point load, metres. */
export const pointLoadDeflection = (pointLoadN: number, spanM: number, inertiaM4: number, youngsPa: number = CONFIG.steelE): number =>
  (pointLoadN * spanM ** 3) / (48 * youngsPa * inertiaM4);

export function evaluateDesign(m: CraneModel): CheckResult[] {
  const out: CheckResult[] = [];
  const Sm = m.spanMm / 1000;
  const P = (m.capacityT + m.trolleyWeightT) * 1000 * GRAVITY;
  const trolleyNote = m.trolleyWeightGiven ? 'Trolley and hoist mass is your input.' : `Trolley and hoist mass assumed ${CONFIG.trolleyMassShare * 100} % of capacity (Estimate, change it in Hoist and trolley).`;

  // F3: deflection limit
  out.push({
    id: 'deflection-limit', status: 'info', label: 'Allowable girder deflection', value: `${(m.deflectionLimit).toFixed(0)} mm (L/${CONFIG.deflectionDivisor})`,
    basis: `δ ≤ L/${CONFIG.deflectionDivisor} under rated load plus trolley, without impact.`, badge: 'Standard', source: CMAA_GUIDE,
    assumptions: ['CMAA 74 limit as quoted by CMAA. This sheet follows FEM/ISO terms, but the FEM 1.001 / EN 15011 limit could not be verified (secondary sources give L/600 to L/1000).', 'The limit is a configurable constant, not a conclusion.'],
    why: 'A stiff girder keeps the trolley from drifting downhill and the hook from bouncing. The limit is a fraction of the span so a longer span is allowed to move more in absolute terms.',
  });

  // F4: required stiffness
  const I = requiredInertia(P, Sm);
  out.push({
    id: 'required-stiffness', status: 'info', label: 'Required girder stiffness (I)', value: `${(I * 1e12).toExponential(2)} mm⁴ (${I.toExponential(2)} m⁴)`,
    basis: `I ≥ ${CONFIG.deflectionDivisor}·P·L² / (48·E) with P = rated load + trolley = ${(P / 1000).toFixed(1)} kN, L = ${Sm} m, E = ${CONFIG.steelE / 1e9} GPa.`, badge: 'Rule of thumb',
    source: { name: 'Beam theory (midspan point load) with the CMAA limit', url: CMAA_GUIDE.url },
    assumptions: [trolleyNote, 'Girder treated as simply supported with the whole load at midspan carried by one girder; girder self-weight excluded.', 'Not compared with an actual section: this tool does not size the girder.'],
    why: 'Midspan deflection is P·L³/(48·E·I). Setting it equal to the limit and solving for I gives the stiffness a girder section must at least have. Give this number to whoever sizes the section.',
  });

  // wheelbase (standard)
  const minW = m.spanMm * CONFIG.minWheelbaseRatio;
  out.push({
    id: 'wheelbase', status: m.wheelbase >= minW ? 'pass' : 'fail', label: 'End-carriage wheelbase', value: `${m.wheelbase} mm (min. ${Math.round(minW)} mm)`,
    basis: 'Wheelbase ≥ span/8.', badge: 'Standard', source: CMAA_FAQ, assumptions: ['The wheelbase itself is an Estimate; this check only confirms it respects the CMAA 74 minimum.'],
    why: 'A short wheelbase on a long span lets the bridge skew, which loads the wheel flanges and rails sideways.',
  });

  // F6: wheel load
  out.push({
    id: 'wheel-load', status: m.wheelLoadKN <= RAIL_LOAD_LIMIT_KN[m.rail.section] ? 'info' : 'warn', label: 'Max static wheel load', value: `${m.wheelLoadKN.toFixed(1)} kN`,
    basis: 'R = [ (Q+Gt)(L−a)/L + Gb/2 ] / n_wheels with the hook at the nearer end approach.', badge: 'Estimate',
    source: { name: 'Statics; plausibility vs the company sample (74.8 kN)', url: 'https://en.wikipedia.org/wiki/Overhead_crane' },
    assumptions: [trolleyNote, m.craneWeightGiven ? 'Crane weight is your input and is assumed to include the trolley.' : 'Crane weight is an Estimate fitted to two manufacturer tables (Low confidence).', 'Static only: no impact or skew factors.', 'Rail load limits come from a blog table, not a standard.'],
    why: 'The heaviest wheel load happens when the loaded hook is as close as it can get to one rail. The runway designer needs this number.',
  });

  // F10: consider double girder (warning only, never an error)
  const over = m.capacityT > CONFIG.doubleGirderHintCapacityT || Sm > CONFIG.doubleGirderHintSpanM;
  out.push({
    id: 'consider-double', status: over ? 'warn' : 'pass', label: 'Single girder suitability', value: over ? 'Consider a double girder' : 'Within the usual single-girder range',
    basis: `Single girders are typically chosen up to about ${CONFIG.doubleGirderHintCapacityT} t and ${CONFIG.doubleGirderHintSpanM} m span.`, badge: 'Rule of thumb',
    source: { name: 'Vendor guidance (Low-Medium confidence, sources range from 25 to 31.5 m)', url: 'https://www.bettercrane.com/overhead-crane/specifications/' },
    assumptions: ['Thresholds are configurable house defaults. The company sample (10 t, 25 m single girder) is inside the range.'],
    why: 'Longer or heavier single girders need very deep sections to stay stiff, so a double girder often becomes the better option. Typically, not always.',
  });

  // F7/F11: information that explains what is NOT checked
  out.push({
    id: 'duty', status: 'info', label: 'Duty groups', value: `A${m.inputs.dutyGroup} · hoist ${m.inputs.hoistGroup} · travel ${m.inputs.travelGroup}`,
    basis: 'Printed as given. FEM crane groups A1-A8 and ISO mechanism groups M1-M8.', badge: 'Input',
    source: { name: 'IS 3177 / ISO 4301 (not read in full); mechanism table from secondary sources', url: 'https://www.cranebuzz.com/planning/Overhead_Crane_Hoist_Duty_Comparisons.pdf' },
    assumptions: ['No check that the groups suit your duty: that needs lifts per hour, load spectrum and running time, which are not inputs.', 'No CMAA-to-FEM conversion is offered because no authoritative mapping was found.'],
    why: 'The groups decide how long components last. They are your engineer\'s call, so the tool records them and does not judge them.',
  });
  out.push({
    id: 'camber', status: 'info', label: 'Camber and live deflection', value: `camber ≈ ${Math.round(m.camber)} mm`,
    basis: 'Camber offsets dead-load sag, so the check above applies to the live (rated load + trolley) deflection only.', badge: 'Rule of thumb',
    source: { name: 'Kino Cranes girder pre-sizing note (camber ≈ L/1000)', url: 'https://www.kinocranes.com/online-tools/girder-pre-sizing-estimator/' }, assumptions: ['Stated as an assumption: Medium confidence.'],
    why: 'A cambered girder is built slightly arched so that it is level once the crane\'s own weight bends it.',
  });
  return out;
}
