import { DRIVE_LABEL, mechLabel, type DriveType } from './constants';
import type { CraneModel } from './model';

/** One line of the sheet's TECHNICAL DATA table. `field` is the input that drives it (for hover linking in the UI). */
export interface TechRow {
  label: string;
  value: string;
  estimate: boolean;
  field: string | null;
}

const trim = (n: number): string => String(Number(n.toFixed(2)));

function speedText(fast: number, slow: number | null, drive: DriveType, twoSpeedNeedsSlow = true): string {
  if (drive === 'stepless') return `0-${trim(fast)} m/min ${DRIVE_LABEL[drive]}`;
  if (drive === 'two-speed' && slow !== null && twoSpeedNeedsSlow) return `${trim(fast)}/${trim(slow)} m/min ${DRIVE_LABEL[drive]}`;
  return `${trim(fast)} m/min`;
}

/** Rows bound to the same inputs as the form; anything not given prints "TBC" (to be confirmed), never an invented number. */
export function technicalRows(m: CraneModel): TechRow[] {
  const i = m.inputs;
  const hoistSpeed = i.hoistSpeedSlowMpm !== null ? `${trim(i.hoistSpeedFastMpm)}/${trim(i.hoistSpeedSlowMpm)} m/min ${DRIVE_LABEL['two-speed']}` : `${trim(i.hoistSpeedFastMpm)} m/min`;
  const power = `${i.supplyVoltageV}V${i.controlVoltageV !== null ? `/${i.controlVoltageV}V` : ''}/${i.supplyFrequencyHz}Hz`;
  return [
    { label: 'LOAD', value: `${trim(m.capacityT)} t`, estimate: false, field: 'capacityT' },
    { label: 'SPAN', value: `${trim(m.spanMm / 1000)} m`, estimate: false, field: 'spanM' },
    { label: 'LIFTING HEIGHT', value: `${trim(m.liftMm / 1000)} m`, estimate: false, field: 'liftHeightM' },
    { label: 'HOISTING SPEED', value: hoistSpeed, estimate: false, field: 'hoistSpeedFastMpm' },
    { label: 'TRAVERSING SPEED', value: speedText(i.traverseSpeedMpm, null, i.traverseDrive, false), estimate: false, field: 'traverseSpeedMpm' },
    { label: 'TRAVELLING SPEED', value: speedText(i.travelSpeedMpm, null, i.travelDrive, false), estimate: false, field: 'travelSpeedMpm' },
    { label: 'WEIGHT OF TROLLEY', value: i.trolleyWeightT !== null ? `${trim(i.trolleyWeightT)} t` : 'TBC', estimate: false, field: 'trolleyWeightT' },
    { label: 'WEIGHT OF CRANE', value: i.craneWeightT !== null ? `${trim(i.craneWeightT)} t` : 'TBC', estimate: false, field: 'craneWeightT' },
    { label: 'POWER SUPPLY', value: power, estimate: false, field: 'supplyVoltageV' },
    { label: 'CRANE GROUP', value: `FEM A${i.dutyGroup}`, estimate: false, field: 'dutyGroup' },
    { label: 'HOIST GROUP', value: mechLabel(i.hoistGroup), estimate: false, field: 'hoistGroup' },
    { label: 'BRIDGE TRAVEL GROUP', value: mechLabel(i.travelGroup), estimate: false, field: 'travelGroup' },
    { label: 'SUPPLY POWER', value: i.supplyPowerKw !== null ? `${trim(i.supplyPowerKw)} kW` : 'TBC', estimate: false, field: 'supplyPowerKw' },
    { label: 'BRIDGE PAINT', value: i.paintColour || 'TBC', estimate: false, field: 'paintColour' },
    { label: 'MAX. STATIC WHEEL LOAD', value: `${m.wheelLoadKN.toFixed(1)} kN*`, estimate: true, field: null },
  ];
}
