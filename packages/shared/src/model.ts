import { CONFIG, GRAVITY, RAIL_LOAD_LIMIT_KN, RAIL_SECTIONS, WHEEL_SERIES, type CraneType, type RailSection } from './constants';
import type { CraneInputs } from './schema';

/**
 * Parametric model: validated inputs -> derived dimensions with provenance (single-girder, top-running).
 *
 * Every number carries a rule ID (F-xx) from RESEARCH_NOTES.md and a confidence. Almost everything
 * that is not an input is an ESTIMATE: this is a layout/proposal tool, not a structural design check.
 * Lengths are millimetres; z is up with the rail top as datum (z = 0); x runs along the bridge from
 * the left rail centre-line (x = 0) to the right (x = span); y runs along the runway.
 */

export type DimStatus = 'input' | 'standard' | 'estimate';
export type Confidence = 'High' | 'Medium' | 'Low' | 'Estimate' | 'n/a';
export type PartId = 'crane' | 'girder' | 'end-carriage' | 'wheel' | 'rail' | 'hoist' | 'hook' | 'floor' | 'building' | 'pendant';

export type DimGroup = 'Main' | 'Girder' | 'End carriage and wheels' | 'Hoist and hook' | 'Building clearances' | 'Loads and limits';

export interface DimInfo {
  key: string;
  label: string;
  value: number;
  unit: 'mm' | 'kN' | 't' | '';
  status: DimStatus;
  /** Symbolic rule. */
  formula: string;
  /** The same rule with this design's numbers substituted. */
  working: string;
  /** Rule ID(s) in RESEARCH_NOTES.md. */
  source: string;
  confidence: Confidence;
  part: PartId;
  group: DimGroup;
  /** Plain-language explanation shown in tooltips. */
  help: string;
}

export interface Assumption {
  id: string;
  text: string;
  source: string;
  confidence: Confidence;
}

export interface CraneModel {
  inputs: CraneInputs;
  type: CraneType;
  spanMm: number;
  liftMm: number;
  capacityT: number;
  depthRatio: number;
  girderDepth: number;
  girderWidth: number;
  wheelbase: number;
  wheelDia: number;
  wheelsPerEnd: 2 | 4;
  bogiePitch: number;
  endOverhang: number;
  overallLength: number;
  overallWidth: number;
  rail: { section: RailSection; label: string; headWidth: number; height: number; baseWidth: number; auto: boolean };
  girderBottomZ: number;
  girderTopZ: number;
  hookHighZ: number;
  hookLowZ: number;
  floorZ: number;
  headroom: number;
  /** Rail top above floor: your input, or the minimum that gives the lift height. */
  railHeightAboveFloor: number;
  minRailHeightAboveFloor: number;
  wallClearance: number;
  buildingWidth: number;
  pendantHeight: number;
  hookApproachL: number;
  hookApproachR: number;
  usableTravel: number;
  trolleyX: number;
  hoistWheelbase: number;
  hoistLengthX: number;
  hoistWidthY: number;
  hoistBodyHeight: number;
  hoistHeadroom: number;
  /** Weights used in calculations (kg-free: tonnes). `*Given` tells whether they are your inputs. */
  trolleyWeightT: number;
  craneWeightT: number;
  trolleyWeightGiven: boolean;
  craneWeightGiven: boolean;
  endLoadKN: number;
  wheelLoadKN: number;
  deflectionLimit: number;
  camber: number;
  dims: DimInfo[];
  assumptions: Assumption[];
}

const ceilTo = (x: number, n: number): number => Math.ceil(x / n - 1e-9) * n;
const roundTo = (x: number, n: number): number => Math.round(x / n) * n;
const fmt = (x: number): string => (Number.isInteger(x) ? String(x) : x.toFixed(1));

export function deriveModel(inputs: CraneInputs): CraneModel {
  const Q = inputs.capacityT;
  const A = inputs.dutyGroup;
  const S = Math.round(inputs.spanM * 1000);
  const Sm = S / 1000;
  const lift = Math.round(inputs.liftHeightM * 1000);
  const dims: DimInfo[] = [];

  // F-21 (Low): hook approach a = t_wb/2 + 450, t_wb = 800 + 60 Q. Calibrated to the sample's 1150; yours override it.
  const hoistWheelbase = 800 + 60 * Q;
  const estApproach = roundTo(hoistWheelbase / 2 + 450, 10);
  const hookApproachL = inputs.hookApproachLeftMm ?? estApproach;
  const hookApproachR = inputs.hookApproachRightMm ?? estApproach;
  const aMin = Math.min(hookApproachL, hookApproachR);

  // Weights: yours if given, else estimates. F-10 (Low): fit to two vendor tables, single girder = 0.61 x double girder.
  const trolleyWeightGiven = inputs.trolleyWeightT !== null;
  const craneWeightGiven = inputs.craneWeightT !== null;
  const trolleyWeightT = inputs.trolleyWeightT ?? CONFIG.trolleyMassShare * Q;
  const slope = 0.534 + 0.0103 * (Q - 10);
  const intercept = Math.max(0.4, 1.22 + 0.211 * (Q - 10));
  const craneEst = Math.max(0.5, 0.61 * (intercept + slope * Sm));
  const craneWeightT = inputs.craneWeightT ?? craneEst;

  // F-11 (Estimate): F6 statics with the hook at the nearer end approach; crane weight assumed to include the trolley.
  const endLoadKN = (Q + trolleyWeightT) * GRAVITY * ((S - aMin) / S) + (craneWeightT * GRAVITY) / 2;

  // F-12 / F-09 (Estimate): two wheels per end unless one would exceed 60 % of the largest catalogue wheel.
  const largest = WHEEL_SERIES[WHEEL_SERIES.length - 1]!;
  const allowKN = (w: { maxLoadT: number }): number => 0.6 * w.maxLoadT * GRAVITY;
  const wheelsPerEnd: 2 | 4 = endLoadKN / 2 <= allowKN(largest) ? 2 : 4;
  const wheelLoadKN = endLoadKN / wheelsPerEnd;
  const wheelPick = WHEEL_SERIES.find((w) => allowKN(w) >= wheelLoadKN) ?? largest;
  const wheelDia = wheelPick.diameter;

  // F-13 / F-14: rail from your choice or the lightest section whose limit covers the wheel load.
  const railOrder: RailSection[] = ['F50x30', 'A45', 'A55', 'A65', 'A75', 'A100'];
  const railAuto = inputs.railType === 'auto';
  const railSection: RailSection = railAuto ? (railOrder.find((r) => RAIL_LOAD_LIMIT_KN[r] >= wheelLoadKN) ?? 'A100') : (inputs.railType as RailSection);
  const rs = RAIL_SECTIONS[railSection];

  // F-03 / F-04 (Estimate): wheelbase, never below CMAA 74 span/8.
  const wMin = 1500 + 50 * Q;
  const wheelbase = ceilTo(Math.max(S / 7, wMin), 50);

  // F-05 / F-06 (Estimate): girder depth from the Kino L/18..L/14 range plus a capacity floor.
  const depthRatio = 18 - (4 * (A - 1)) / 7;
  const hMin = 600 + 40 * Q;
  const girderDepth = ceilTo(Math.max(S / depthRatio, hMin), 50);
  // F-07 (Low): width from Kino B ~ H/3..H/2, >= L/50.
  const girderWidth = ceilTo(Math.max(girderDepth / 2.5, S / 50), 10);

  // F-15 / F-16 (Estimate): calibrated to the sample (25270 long, 4310 wide, wheelbase 3800, dia 250).
  const endOverhang = roundTo(wheelDia / 2 + 10, 5);
  const overallLength = S + 2 * endOverhang;
  const overallWidth = wheelbase + wheelDia + 260;
  const bogiePitch = wheelsPerEnd === 4 ? roundTo(1.6 * wheelDia, 10) : 0;

  // F-17 (Estimate): girder bottom sits below the rail top.
  const d = roundTo(wheelDia / 2 + 55, 5);
  const girderBottomZ = -d;
  const girderTopZ = girderDepth - d;

  // F-18 (Estimate): hoist headroom, girder bottom to highest hook; low-headroom value = the sample's 620 mm at 10 t.
  const hoistHeadroomEst = inputs.lowHeadroomHoist ? 520 + 10 * Q : 1170 + 50 * Q;
  const railGiven = inputs.railHeightAboveFloorMm !== null;
  // With your rail height the highest hook position follows from it and the lift; otherwise it is estimated.
  const hookOffset = railGiven ? (inputs.railHeightAboveFloorMm as number) - lift : d + hoistHeadroomEst;
  const hoistHeadroom = hookOffset - d;
  const hookHighZ = -hookOffset;
  const hoistBodyHeight = Math.max(0, Math.round(Math.min(hoistHeadroom, hoistHeadroomEst) * 0.55));
  const headroom = girderTopZ;

  const hookLowZ = hookHighZ - lift;
  const minRailHeightAboveFloor = lift + d + hoistHeadroomEst;
  const railHeightAboveFloor = inputs.railHeightAboveFloorMm ?? minRailHeightAboveFloor;
  const floorZ = hookLowZ;

  const usableTravel = S - hookApproachL - hookApproachR;
  const trolleyX = hookApproachL + (usableTravel * inputs.trolleyPositionPct) / 100;
  const hoistLengthX = hoistWheelbase + 400;
  const hoistWidthY = Math.max(girderWidth + 500, Math.round(0.9 * hoistWheelbase + 300));

  const wallClearance = inputs.wallClearanceMm;
  const buildingWidth = S + 2 * wallClearance;
  const deflectionLimit = S / CONFIG.deflectionDivisor;
  const camber = S / 1000;

  const add = (x: DimInfo): void => {
    dims.push(x);
  };
  const est = (given: boolean): DimStatus => (given ? 'input' : 'estimate');

  add({ key: 'span', label: 'Span (rail centre to rail centre)', value: S, unit: 'mm', status: 'input', formula: 'S = input', working: `S = ${S}`, source: 'IS 3177 Annex A', confidence: 'High', part: 'crane', group: 'Main', help: 'Distance between the centre-lines of the two runway rails. You choose this.' });
  add({ key: 'overallLength', label: 'Overall length (over end carriages)', value: overallLength, unit: 'mm', status: 'estimate', formula: 'L = S + 2·e', working: `L = ${S} + 2·${endOverhang} = ${overallLength}`, source: 'F-15', confidence: 'Estimate', part: 'end-carriage', group: 'Main', help: 'How far the crane reaches past the two rails. The sample drawing is span + 270 mm.' });
  add({ key: 'overallWidth', label: 'Overall width (along the runway)', value: overallWidth, unit: 'mm', status: 'estimate', formula: 'B = W + Ø + 260', working: `B = ${wheelbase} + ${wheelDia} + 260 = ${overallWidth}`, source: 'F-16', confidence: 'Estimate', part: 'end-carriage', group: 'Main', help: 'Length of one end carriage including wheels and buffers, measured along the runway.' });
  add({ key: 'girderDepth', label: 'Girder depth', value: girderDepth, unit: 'mm', status: 'estimate', formula: 'h = ceil50( max( S / r , h_min ) ),  r = 18 − 4(A−1)/7', working: `r = ${fmt(depthRatio)}; h = ceil50(max(${S}/${fmt(depthRatio)}, ${hMin})) = ${girderDepth}`, source: 'F-05, F-06', confidence: 'Estimate', part: 'girder', group: 'Girder', help: 'Height of the main girder. Heavier duty groups get a deeper (stiffer) girder. A proportioning rule of thumb, not a structural check.' });
  add({ key: 'girderWidth', label: 'Girder width', value: girderWidth, unit: 'mm', status: 'estimate', formula: 'b = ceil10( max( h / 2.5 , S / 50 ) )', working: `b = ceil10(max(${girderDepth}/2.5, ${S}/50)) = ${girderWidth}`, source: 'F-07', confidence: 'Low', part: 'girder', group: 'Girder', help: 'Width of the box girder. Kino Cranes suggests H/3 to H/2 and at least span/50.' });
  add({ key: 'deflectionLimit', label: 'Allowable girder deflection', value: Math.round(deflectionLimit), unit: 'mm', status: 'standard', formula: `δ_max = S / ${CONFIG.deflectionDivisor}`, working: `δ_max = ${S}/${CONFIG.deflectionDivisor} = ${deflectionLimit.toFixed(1)}`, source: 'F-08', confidence: 'High', part: 'girder', group: 'Girder', help: 'CMAA 74 limit for rated load plus trolley, as quoted by CMAA. The FEM/EN 15011 value could not be verified (sources disagree, L/600 to L/1000).' });
  add({ key: 'camber', label: 'Suggested camber', value: Math.round(camber), unit: 'mm', status: 'estimate', formula: 'camber ≈ S / 1000', working: `camber ≈ ${S}/1000 = ${camber.toFixed(1)}`, source: 'F-08', confidence: 'Low', part: 'girder', group: 'Girder', help: 'Upward pre-bend so the girder is level under dead load (Kino Cranes rule of thumb). Not drawn.' });
  add({ key: 'wheelbase', label: 'Wheelbase (outer wheel centres)', value: wheelbase, unit: 'mm', status: 'estimate', formula: 'W = ceil50( max( S / 7 , W_min ) ),  W ≥ S / 8', working: `W = ceil50(max(${S}/7, ${wMin})) = ${wheelbase}  (CMAA 74 floor S/8 = ${Math.round(S / 8)})`, source: 'F-03, F-04', confidence: 'Estimate', part: 'end-carriage', group: 'End carriage and wheels', help: 'Distance between the outer wheels of one end carriage. A longer wheelbase resists skewing; CMAA 74 requires at least span/8.' });
  add({ key: 'wheelDia', label: 'Wheel tread diameter', value: wheelDia, unit: 'mm', status: 'estimate', formula: 'smallest IS 3177 size with 0.6 × catalogue load ≥ wheel load', working: `${wheelLoadKN.toFixed(0)} kN → Ø${wheelDia} (limit ${allowKN(wheelPick).toFixed(0)} kN)`, source: 'F-09', confidence: 'Estimate', part: 'wheel', group: 'End carriage and wheels', help: 'Chosen from the standard IS 3177 wheel sizes (160, 200, 250, 315, 400, 500) using the estimated wheel load.' });
  add({ key: 'wheelsPerEnd', label: 'Wheels per end carriage', value: wheelsPerEnd, unit: '', status: 'estimate', formula: '2, or 4 (bogie) if a single wheel would exceed 60 % of the largest size', working: `end load ${endLoadKN.toFixed(0)} kN → ${wheelsPerEnd} wheels`, source: 'F-12', confidence: 'Estimate', part: 'wheel', group: 'End carriage and wheels', help: 'Very heavy cranes spread the load over two wheel pairs per end.' });
  add({ key: 'endOverhang', label: 'End overhang beyond rail centre', value: endOverhang, unit: 'mm', status: 'estimate', formula: 'e = Ø / 2 + 10', working: `e = ${wheelDia}/2 + 10 = ${endOverhang}`, source: 'F-15', confidence: 'Estimate', part: 'end-carriage', group: 'End carriage and wheels', help: 'How far each end carriage extends beyond the rail centre-line. Calibrated to the sample (135 mm per side).' });
  add({ key: 'railHead', label: `Rail head width (${rs.label})`, value: rs.headWidth, unit: 'mm', status: railAuto ? 'estimate' : 'standard', formula: railAuto ? 'lightest rail whose load limit ≥ wheel load' : 'rail section chosen by you', working: `${rs.label}: head ${rs.headWidth}, height ${rs.height} (limit ${RAIL_LOAD_LIMIT_KN[railSection]} kN)`, source: railAuto ? 'F-13, F-14' : 'F-14', confidence: railAuto ? 'Low' : 'Medium', part: 'rail', group: 'End carriage and wheels', help: railAuto ? 'Rail chosen automatically from the wheel load using a blog-sourced load table. Override it if your runway is fixed.' : 'Dimensions of the rail section you chose.' });
  add({ key: 'girderBottom', label: 'Girder underside below rail top', value: d, unit: 'mm', status: 'estimate', formula: 'd = Ø / 2 + 55', working: `d = ${wheelDia}/2 + 55 = ${d}`, source: 'F-17', confidence: 'Estimate', part: 'girder', group: 'Building clearances', help: 'The girder hangs slightly below the rail top between the end carriages.' });
  add({ key: 'headroom', label: 'Headroom (rail top to top of girder)', value: headroom, unit: 'mm', status: 'estimate', formula: 'H = h − d', working: `H = ${girderDepth} − ${d} = ${headroom}`, source: 'F-06, F-17', confidence: 'Estimate', part: 'crane', group: 'Building clearances', help: 'Clear height the building needs above the rail top. Check this against your roof truss or the soffit.' });
  add({ key: 'hookOffset', label: 'Rail top to hook (highest position)', value: -hookHighZ, unit: 'mm', status: 'estimate', formula: railGiven ? 'rail height − lift' : 'd + hoist headroom', working: railGiven ? `${inputs.railHeightAboveFloorMm} − ${lift} = ${-hookHighZ}` : `${d} + ${hoistHeadroomEst} = ${-hookHighZ}`, source: 'F-18', confidence: railGiven ? 'Estimate' : inputs.lowHeadroomHoist ? 'Estimate' : 'Low', part: 'hook', group: 'Building clearances', help: 'How far below the rail top the hook sits when fully raised. A low-headroom hoist keeps the hook higher.' });
  add({ key: 'liftHeight', label: 'Lift height (hook travel)', value: lift, unit: 'mm', status: 'input', formula: 'H_L = input', working: `H_L = ${lift}`, source: 'IS 3177 Annex E-3', confidence: 'High', part: 'hook', group: 'Hoist and hook', help: 'Distance the hook travels from its highest to its lowest position.' });
  add({ key: 'railHeight', label: 'Rail top height above floor', value: railHeightAboveFloor, unit: 'mm', status: est(inputs.railHeightAboveFloorMm !== null), formula: inputs.railHeightAboveFloorMm !== null ? 'input' : 'lift + d + hoist headroom', working: inputs.railHeightAboveFloorMm !== null ? `${railHeightAboveFloor} (yours; estimated minimum ${minRailHeightAboveFloor})` : `${lift} + ${d} + ${hoistHeadroomEst} = ${minRailHeightAboveFloor}`, source: 'F-24', confidence: inputs.railHeightAboveFloorMm !== null ? 'High' : 'Estimate', part: 'floor', group: 'Building clearances', help: 'How high the runway rail is above the floor. Leave it empty to get the minimum that gives this lift height.' });
  add({ key: 'wallClearance', label: 'Wall clearance (min., each side)', value: wallClearance, unit: 'mm', status: 'input', formula: 'input', working: `${wallClearance}`, source: 'sample "Min.235"', confidence: 'Medium', part: 'building', group: 'Building clearances', help: 'Smallest gap between the rail centre-line and the wall. The sample uses 235 mm.' });
  add({ key: 'buildingWidth', label: 'Building width needed', value: buildingWidth, unit: 'mm', status: 'estimate', formula: 'S + 2 × wall clearance', working: `${S} + 2·${wallClearance} = ${buildingWidth}`, source: 'F-25', confidence: 'Low', part: 'building', group: 'Building clearances', help: 'Clear width between walls. CED Engineering says the span is about 500 mm less than the building width; the sample is 470.' });
  add({ key: 'pendantHeight', label: 'Pendant height above floor', value: inputs.pendantHeightMm, unit: 'mm', status: 'input', formula: 'input', working: `${inputs.pendantHeightMm}`, source: 'sample (1000)', confidence: 'Medium', part: 'pendant', group: 'Hoist and hook', help: 'Height of the pendant push-button station above the floor.' });
  add({ key: 'hookApproachL', label: 'Hook approach, left (min.)', value: hookApproachL, unit: 'mm', status: est(inputs.hookApproachLeftMm !== null), formula: inputs.hookApproachLeftMm !== null ? 'input' : 'a = t_wb / 2 + 450,  t_wb = 800 + 60·Q', working: inputs.hookApproachLeftMm !== null ? `${hookApproachL}` : `a = ${hoistWheelbase}/2 + 450 = ${hookApproachL}`, source: 'F-21', confidence: inputs.hookApproachLeftMm !== null ? 'High' : 'Low', part: 'hook', group: 'Hoist and hook', help: 'Closest the hook can get to the left rail centre-line. Hoist makers publish this; leave empty to use an estimate.' });
  add({ key: 'hookApproachR', label: 'Hook approach, right (min.)', value: hookApproachR, unit: 'mm', status: est(inputs.hookApproachRightMm !== null), formula: inputs.hookApproachRightMm !== null ? 'input' : 'a = t_wb / 2 + 450,  t_wb = 800 + 60·Q', working: inputs.hookApproachRightMm !== null ? `${hookApproachR}` : `a = ${hoistWheelbase}/2 + 450 = ${hookApproachR}`, source: 'F-21', confidence: inputs.hookApproachRightMm !== null ? 'High' : 'Low', part: 'hook', group: 'Hoist and hook', help: 'Closest the hook can get to the right rail centre-line.' });
  add({ key: 'usableTravel', label: 'Hook travel along the bridge', value: usableTravel, unit: 'mm', status: 'estimate', formula: 'S − a_left − a_right', working: `${S} − ${hookApproachL} − ${hookApproachR} = ${usableTravel}`, source: 'F-21', confidence: 'Estimate', part: 'hook', group: 'Hoist and hook', help: 'How far the hook can move between its two end stops.' });
  add({ key: 'trolleyWeight', label: 'Trolley weight', value: Number(trolleyWeightT.toFixed(2)), unit: 't', status: est(trolleyWeightGiven), formula: trolleyWeightGiven ? 'input' : `${CONFIG.trolleyMassShare * 100} % of capacity`, working: trolleyWeightGiven ? `${trolleyWeightT} t` : `${CONFIG.trolleyMassShare}·${Q} = ${trolleyWeightT.toFixed(2)} t`, source: 'F-26', confidence: trolleyWeightGiven ? 'High' : 'Estimate', part: 'hoist', group: 'Loads and limits', help: 'From the hoist maker. If empty, 10 % of capacity is assumed for calculations and the sheet says TBC.' });
  add({ key: 'craneWeight', label: 'Crane weight (incl. trolley)', value: Number(craneWeightT.toFixed(1)), unit: 't', status: est(craneWeightGiven), formula: craneWeightGiven ? 'input' : 'm = f(Q, S); single girder = 0.61 × double-girder fit', working: craneWeightGiven ? `${craneWeightT} t` : `${craneWeightT.toFixed(1)} t`, source: 'F-10', confidence: craneWeightGiven ? 'High' : 'Low', part: 'crane', group: 'Loads and limits', help: 'If empty, a rough estimate fitted to two manufacturer tables is used for the wheel load and the sheet says TBC. Do not quote it.' });
  add({ key: 'wheelLoad', label: 'Max static wheel load (approx.)', value: Number(wheelLoadKN.toFixed(1)), unit: 'kN', status: 'estimate', formula: 'R = ( (Q+Gt)·g·(S−a)/S + Gb·g/2 ) / n_wheels', working: `( (${Q}+${trolleyWeightT.toFixed(2)})·9.81·(${S}−${aMin})/${S} + ${craneWeightT.toFixed(1)}·9.81/2 ) / ${wheelsPerEnd} = ${wheelLoadKN.toFixed(1)} kN`, source: 'F-11', confidence: 'Estimate', part: 'wheel', group: 'Loads and limits', help: 'Static load on the most heavily loaded wheel with the hook at its nearer end stop. No dynamic factors.' });

  const assumptions: Assumption[] = [
    { id: 'A1', text: 'Component outlines (hoist, trolley, hook, end carriage, runway beam, pendant) are schematic. Only the printed dimensions are modelled.', source: 'RESEARCH_NOTES §3(c)', confidence: 'n/a' },
    { id: 'A2', text: 'Top-running single-girder crane with underhung hoist and pendant control. No cab, double girder, under-running or second hoist.', source: 'RESEARCH_NOTES §3(c)', confidence: 'n/a' },
    { id: 'A3', text: inputs.railHeightAboveFloorMm !== null ? 'Rail height above floor is yours: the highest hook position is derived from it and the lift, and the hook is assumed to reach the floor.' : 'The hook is assumed to reach floor level at its lowest position.', source: 'F-24', confidence: 'Estimate' },
    { id: 'A4', text: 'Girder depth, width, estimated weights and loads are proportioning heuristics, not a design check: the structure still needs calculating to your standard.', source: 'F-05 to F-11', confidence: 'Estimate' },
    { id: 'A5', text: railAuto ? `Rail auto-selected as ${rs.label} from the wheel load of ${wheelLoadKN.toFixed(0)} kN using a blog-sourced load table (not a standard).` : `Rail ${rs.label} chosen by you; check its load limit (${RAIL_LOAD_LIMIT_KN[railSection]} kN) against the real wheel load.`, source: 'F-13', confidence: 'Low' },
    { id: 'A6', text: 'Crane weight is assumed to include the trolley. Weights you leave empty print as TBC on the sheet, and estimates are used only inside the wheel-load calculation.', source: 'F-10, F-26', confidence: 'Estimate' },
    { id: 'A7', text: 'Drawn to true scale, one scale per view (printed under each view). The company sample says "drawing not in scale"; whether Modern Crane Co wants that is an open question.', source: 'RESEARCH_NOTES §1a', confidence: 'n/a' },
  ];

  return {
    inputs, type: inputs.craneType, spanMm: S, liftMm: lift, capacityT: Q, depthRatio, girderDepth, girderWidth, wheelbase, wheelDia, wheelsPerEnd, bogiePitch, endOverhang, overallLength, overallWidth,
    rail: { section: railSection, label: rs.label, headWidth: rs.headWidth, height: rs.height, baseWidth: rs.baseWidth, auto: railAuto },
    girderBottomZ, girderTopZ, hookHighZ, hookLowZ, floorZ, headroom, railHeightAboveFloor, minRailHeightAboveFloor, wallClearance, buildingWidth, pendantHeight: inputs.pendantHeightMm,
    hookApproachL, hookApproachR, usableTravel, trolleyX, hoistWheelbase, hoistLengthX, hoistWidthY, hoistBodyHeight, hoistHeadroom,
    trolleyWeightT, craneWeightT, trolleyWeightGiven, craneWeightGiven, endLoadKN, wheelLoadKN, deflectionLimit, camber, dims, assumptions,
  };
}
