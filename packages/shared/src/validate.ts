import { GRAVITY, RAIL_LOAD_LIMIT_KN, WHEEL_SERIES } from './constants';
import { deriveModel, type CraneModel } from './model';
import { craneInputsSchema, zodToIssues, type CraneInputs, type Issue } from './schema';

/**
 * Two validation tiers.
 *  - errors block saving and rendering (impossible, unsafe or out-of-envelope geometry);
 *  - warnings allow saving but are shown (unusual but valid).
 * Design-level judgement (deflection, "consider double girder", wheel load) lives in checks.ts.
 */

const err = (path: string, code: string, message: string, hint?: string): Issue => ({ path, severity: 'error', code, message, ...(hint ? { hint } : {}) });
const warn = (path: string, code: string, message: string, hint?: string): Issue => ({ path, severity: 'warning', code, message, ...(hint ? { hint } : {}) });

/** Cross-field rules that need only the inputs. */
export function validateInputs(i: CraneInputs): Issue[] {
  const out: Issue[] = [];
  if (i.capacityT > 20) {
    out.push(err('capacityT', 'single_capacity_max', `A single-girder crane is limited to 20 t here (you chose ${i.capacityT} t).`, 'Reduce the capacity to 20 t or less. Double girders are not built in this tool.'));
  }
  if (i.hoistSpeedSlowMpm !== null && i.hoistSpeedSlowMpm >= i.hoistSpeedFastMpm) {
    out.push(err('hoistSpeedSlowMpm', 'slow_speed_not_slower', 'The slow hoisting speed must be lower than the fast one.', 'Lower the slow speed, or clear it for a single-speed hoist.'));
  }
  if (i.trolleyWeightT !== null && i.craneWeightT !== null && i.trolleyWeightT >= i.craneWeightT) {
    out.push(err('trolleyWeightT', 'trolley_heavier_than_crane', 'The trolley cannot weigh as much as the whole crane (the crane weight includes the trolley).', 'Check both weights, or clear one of them.'));
  }
  if (i.controlVoltageV !== null && i.controlVoltageV >= i.supplyVoltageV) {
    out.push(warn('controlVoltageV', 'control_voltage_high', 'The control voltage is not lower than the supply voltage; control circuits are normally low voltage.', 'Check the value (the sample uses 48 V on a 380 V supply).'));
  }
  if (i.dutyGroup >= 7) {
    out.push(warn('dutyGroup', 'single_duty_heavy', `Group A${i.dutyGroup} is very intensive; single-girder cranes are usually supplied for A3 to A4 (vendor practice).`, 'Check this combination with your engineering team.'));
  }
  if (i.liftHeightM > 18) {
    out.push(warn('liftHeightM', 'single_lift_high', `A ${i.liftHeightM} m lift is above the usual 6 to 18 m for single-girder hoists.`));
  }
  if (i.spanM < 7.5) {
    out.push(warn('spanM', 'span_short', `A span of ${i.spanM} m is shorter than the usual 7.5 m minimum in catalogues.`));
  }
  return out;
}

/** Rules that need the derived geometry. */
export function checkModel(m: CraneModel): Issue[] {
  const out: Issue[] = [];
  if (m.usableTravel < 1000) {
    out.push(err('spanM', 'span_too_short_for_hoist', `Only ${Math.round(m.usableTravel)} mm of hook travel is left: the hook approaches (${m.hookApproachL} and ${m.hookApproachR} mm) take most of the ${m.spanMm} mm span.`, 'Increase the span, reduce the capacity, or lower the hook approaches.'));
  }
  const largest = WHEEL_SERIES[WHEEL_SERIES.length - 1]!;
  if (m.wheelLoadKN > 0.6 * largest.maxLoadT * GRAVITY) {
    out.push(err('capacityT', 'wheel_load_too_high', `Estimated wheel load ${m.wheelLoadKN.toFixed(0)} kN exceeds the largest wheel in this model.`, 'Reduce the span or capacity.'));
  }
  if (m.hoistHeadroom < 100) {
    out.push(err('railHeightAboveFloorMm', 'rail_too_low_for_lift', `A rail ${m.inputs.railHeightAboveFloorMm} mm above the floor leaves no room for the hoist: the highest hook would sit only ${Math.round(m.hoistHeadroom)} mm below the girder.`, 'Raise the rail, reduce the lift height, or clear the field to use the minimum.'));
  } else if (m.inputs.railHeightAboveFloorMm !== null && m.minRailHeightAboveFloor - m.inputs.railHeightAboveFloorMm > 100) {
    out.push({ path: 'railHeightAboveFloorMm', severity: 'info', code: 'hook_headroom_tight', message: `Your rail height implies ${Math.round(m.hoistHeadroom)} mm from girder underside to the highest hook; the estimate for this hoist is about ${Math.round(m.minRailHeightAboveFloor - m.liftMm - (m.girderBottomZ * -1))} mm.`, hint: 'Confirm the real hoist headroom with the hoist maker.' });
  }
  const limit = RAIL_LOAD_LIMIT_KN[m.rail.section];
  if (m.wheelLoadKN > limit) {
    out.push(warn('railType', 'rail_undersized', `${m.rail.label} is rated for about ${limit} kN (blog table) but the estimated wheel load is ${m.wheelLoadKN.toFixed(0)} kN.`, 'Choose a heavier rail, or leave the rail on Auto.'));
  }
  return out;
}

export interface Analysis {
  ok: boolean;
  issues: Issue[];
  inputs?: CraneInputs;
  model?: CraneModel;
}

/** Single entry point for the editor (live preview) and the API (authoritative). `model` is only present when ok. */
export function analyze(raw: unknown): Analysis {
  const parsed = craneInputsSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, issues: zodToIssues(parsed.error) };
  const inputs = parsed.data;
  const issues = validateInputs(inputs);
  if (issues.some((x) => x.severity === 'error')) return { ok: false, issues, inputs };
  const model = deriveModel(inputs);
  issues.push(...checkModel(model));
  const ok = !issues.some((x) => x.severity === 'error');
  return ok ? { ok, issues, inputs, model } : { ok, issues, inputs };
}

export const hasErrors = (issues: Issue[]): boolean => issues.some((x) => x.severity === 'error');
