import { CAPACITY_SERIES_T, MECH_GROUPS } from './constants';
import { craneInputsSchema, type CraneInputs } from './schema';

/**
 * Tier 0 "Describe your crane": a deterministic parser, no model. It only ever proposes values;
 * each one is checked against the same Zod field schema the form and the server use, so nothing
 * invalid can come out of it. Values that were guessed or adjusted are reported as "assumed".
 */

export interface FromText {
  field: keyof CraneInputs;
  value: unknown;
  matched: string;
}
export interface Assumed {
  field: keyof CraneInputs;
  value: unknown;
  reason: string;
}
export interface ParseOutcome {
  fields: Partial<CraneInputs>;
  fromText: FromText[];
  assumed: Assumed[];
  /** Things that looked like values but were not valid. */
  rejected: { field: keyof CraneInputs; value: unknown; message: string }[];
  message: string;
}

const NUM = String.raw`(\d+(?:[.,]\d+)?)`;
const toNum = (s: string): number => Number(s.replace(',', '.'));

const USAGE: [RegExp, number, string][] = [
  [/\b(?:continuous|severe)\b/i, 7, 'continuous'],
  [/\bheavy(?:\s+(?:use|duty|service))?\b/i, 6, 'heavy'],
  [/\b(?:medium|moderate|regular|normal|general)\b/i, 5, 'medium'],
  [/\b(?:light|occasional|infrequent)\b/i, 3, 'light'],
];

const nearestStandard = (t: number): number => CAPACITY_SERIES_T.reduce((best, c) => (Math.abs(c - t) < Math.abs(best - t) ? c : best), CAPACITY_SERIES_T[0] as number);

export function parseDescription(text: string): ParseOutcome {
  const fields: Record<string, unknown> = {};
  const fromText: FromText[] = [];
  const assumed: Assumed[] = [];
  const set = (field: keyof CraneInputs, value: unknown, matched: string): void => {
    if (!(field in fields)) {
      fields[field] = value;
      fromText.push({ field, value, matched });
    }
  };
  const m = (re: RegExp): RegExpExecArray | null => re.exec(text);

  // capacity
  const cap = m(new RegExp(String.raw`${NUM}\s*(?:t|ton|tons|tonne|tonnes)\b`, 'i'));
  if (cap && (toNum(cap[1] as string) < 0.8 || toNum(cap[1] as string) > 63)) {
    set('capacityT', toNum(cap[1] as string), cap[0]); // out of the standard range: left to the schema to reject
  } else if (cap) {
    const raw = toNum(cap[1] as string);
    const std = (CAPACITY_SERIES_T as readonly number[]).includes(raw) ? raw : nearestStandard(raw);
    set('capacityT', std, cap[0]);
    if (std !== raw) assumed.push({ field: 'capacityT', value: std, reason: `${raw} t is not a standard capacity; snapped to ${std} t.` });
  }

  // span, lift: keyword before or after the number
  const span = m(new RegExp(String.raw`span\s*(?:of|is|:|=)?\s*${NUM}\s*m\b`, 'i')) ?? m(new RegExp(String.raw`${NUM}\s*m(?:et(?:re|er)s?)?\s*span\b`, 'i'));
  if (span) set('spanM', toNum(span[1] as string), span[0]);
  const lift =
    m(new RegExp(String.raw`(?:lift(?:ing)?(?:\s*height)?|hook\s*height|height\s*of\s*lift)\s*(?:of|is|:|=)?\s*${NUM}\s*m\b`, 'i')) ??
    m(new RegExp(String.raw`${NUM}\s*m(?:et(?:re|er)s?)?\s*(?:of\s*)?(?:lift(?:ing)?(?:\s*height)?|hook\s*height)\b`, 'i'));
  if (lift) set('liftHeightM', toNum(lift[1] as string), lift[0]);

  // a lone "25 m" with no keyword is most likely the span
  if (!('spanM' in fields)) {
    const used = lift?.[0] ?? '';
    const bare = [...text.replace(used, ' ').matchAll(new RegExp(String.raw`${NUM}\s*m\b`, 'gi'))][0];
    if (bare) {
      set('spanM', toNum(bare[1] as string), bare[0]);
      assumed.push({ field: 'spanM', value: toNum(bare[1] as string), reason: `"${bare[0].trim()}" had no label; taken as the span.` });
    }
  }

  // FEM crane group, hoist and travel mechanism groups
  const grp = m(/\b(?:fem\s*)?(?:crane\s*group\s*)?A\s?([1-8])\b/i);
  if (grp) set('dutyGroup', Number(grp[1]), grp[0]);
  const hoistG = m(/hoist\s*group\s*M\s?([1-8])/i);
  if (hoistG) set('hoistGroup', `M${hoistG[1]}`, hoistG[0]);
  const travelG = m(/(?:bridge\s*)?travel(?:ling)?\s*group\s*M\s?([1-8])/i);
  if (travelG) set('travelGroup', `M${travelG[1]}`, travelG[0]);

  // wording about use
  if (!('dutyGroup' in fields)) {
    for (const [re, group, word] of USAGE) {
      const u = m(re);
      if (u) {
        set('dutyGroup', group, u[0]);
        assumed.push({ field: 'dutyGroup', value: group, reason: `"${u[0].trim()}" mapped to group A${group} (${word} use). This wording-to-group mapping is an assumption, not a standard.` });
        break;
      }
    }
  }

  // electrical
  const volts = m(/\b(\d{3})\s*v(?:olts?)?\b/i);
  if (volts) set('supplyVoltageV', Number(volts[1]), volts[0]);
  const hz = m(/\b(50|60)\s*hz\b/i);
  if (hz) set('supplyFrequencyHz', Number(hz[1]), hz[0]);

  // speeds and options
  const hoistSpeed = m(new RegExp(String.raw`hoist(?:ing)?\s*speed\s*(?:of|is|:|=)?\s*${NUM}`, 'i'));
  if (hoistSpeed) set('hoistSpeedFastMpm', toNum(hoistSpeed[1] as string), hoistSpeed[0]);
  const low = m(/low[\s-]*head\s*room/i);
  if (low) set('lowHeadroomHoist', true, low[0]);

  // keep only values the real schema accepts
  const rejected: ParseOutcome['rejected'] = [];
  const kept: Record<string, unknown> = {};
  for (const [field, value] of Object.entries(fields)) {
    const shape = (craneInputsSchema.shape as Record<string, { safeParse: (v: unknown) => { success: boolean; error?: { issues: { message: string }[] } } }>)[field];
    const r = shape?.safeParse(value);
    if (r?.success) kept[field] = value;
    else rejected.push({ field: field as keyof CraneInputs, value, message: r?.error?.issues[0]?.message ?? 'Not a valid value.' });
  }
  // an unknown mechanism group can never slip through
  for (const f of ['hoistGroup', 'travelGroup'] as const) if (f in kept && !(MECH_GROUPS as readonly string[]).includes(kept[f] as string)) delete kept[f];

  const filled = Object.keys(kept).length;
  const assumedKept = assumed.filter((a) => a.field in kept);
  const message = filled === 0 ? 'Nothing recognised. Try: "10 tonne crane, 25 m span, 7.9 m lift, FEM A5".' : `${filled} field${filled === 1 ? '' : 's'} filled${assumedKept.length ? `, ${assumedKept.length} assumed` : ''}. Please review.`;
  return { fields: kept as Partial<CraneInputs>, fromText: fromText.filter((f) => f.field in kept), assumed: assumedKept, rejected, message };
}
