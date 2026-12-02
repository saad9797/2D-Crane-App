import { CRANE_TYPE_LABEL, STATUS_LABEL, STATUS_STAMP } from './constants';
import type { CraneModel } from './model';
import { translate, type Box, type Prim, type Scene, type TextPrim, type ViewId, type ViewInfo } from './scene';
import { technicalRows } from './technical';
import { buildEnd, buildFront, buildPlan, type ViewResult } from './views';

/**
 * Sheet composition: A3 landscape, ISO 5457-style frame (20 mm filing margin, 10 mm elsewhere), grid
 * reference marks (6 columns x 8 rows, as on the company sample), first-angle layout.
 *
 *   left column   front elevation, plan         (largest scale at which both fit)
 *   right column  section A-A on top, technical data below
 *   bottom        notes (left), title block (right); vertical status stamp on the right edge
 */

export const SHEET_W = 420;
export const SHEET_H = 297;
export const FRAME = { x1: 20, y1: 10, x2: 410, y2: 287 };
const AREA = { x1: 24, y1: 14, x2: 392 };
const RIGHT = { x1: 288, x2: 392, endBottom: 156, techY: 160, techBottom: 228 };
export const TB = { x1: 232, y1: 231, x2: 410, y2: 287 };
const STAMP = { x1: 396, x2: 406, y1: 96, y2: 226 };
const LEFT_BOTTOM = 250;
const GAP = 8;
export const GRID = { cols: 6, rows: 8 };

/** ISO 5455 reduction scales plus intermediates so the sheet is used well (the intermediates are not ISO-preferred). */
export const SCALES = [20, 25, 50, 75, 100, 125, 150, 200, 250, 300, 400, 500, 750, 1000] as const;

export interface SheetMeta {
  name: string;
  /** Design version number, printed as the revision. */
  revision: number;
  /** ISO date (kept as input so the engine stays deterministic). */
  date: string;
}

const w = (b: Box): number => b.x2 - b.x1;
const h = (b: Box): number => b.y2 - b.y1;

function shift(v: ViewResult, view: ViewId, dx: number, dy: number): ViewResult {
  return { prims: v.prims.map((p) => ({ ...translate(p, dx, dy), view })), box: { x1: v.box.x1 + dx, y1: v.box.y1 + dy, x2: v.box.x2 + dx, y2: v.box.y2 + dy } };
}

interface Chosen {
  main: number;
  end: number;
  front: ViewResult;
  plan: ViewResult;
  endView: ViewResult;
}

export function chooseScales(m: CraneModel): Chosen {
  const leftMaxW = RIGHT.x1 - 4 - AREA.x1;
  const rightW = RIGHT.x2 - RIGHT.x1;
  const rightH = RIGHT.endBottom - AREA.y1;
  for (const N of SCALES) {
    const front = buildFront(m, N);
    const plan = buildPlan(m, N);
    const left = Math.max(w(front.box), w(plan.box));
    const limit = AREA.x1 + left > TB.x1 - 4 ? TB.y1 - 2 : LEFT_BOTTOM;
    if (left > leftMaxW || h(front.box) + GAP + h(plan.box) > limit - AREA.y1) continue;
    for (const Ne of SCALES.filter((s) => s <= N)) {
      const endView = buildEnd(m, Ne);
      if (w(endView.box) <= rightW && h(endView.box) <= rightH) return { main: N, end: Ne, front, plan, endView };
    }
  }
  const N = SCALES[SCALES.length - 1]!;
  return { main: N, end: N, front: buildFront(m, N), plan: buildPlan(m, N), endView: buildEnd(m, N) };
}

const text = (x: number, y: number, s: string, size: number, o: Partial<TextPrim> = {}): Prim => ({ t: 'text', x, y, text: s, size, anchor: 'start', style: 'dim', layer: 'TEXT', ...o });
const line = (x1: number, y1: number, x2: number, y2: number, layer = 'BORDER', style: 'thin' | 'ghost' = 'thin'): Prim => ({ t: 'line', x1, y1, x2, y2, style, layer });
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Grid reference marks on the frame: columns 1-6 along the top and bottom, rows A-H down the sides. */
function gridMarks(): Prim[] {
  const p: Prim[] = [];
  const cw = (FRAME.x2 - FRAME.x1) / GRID.cols;
  const rh = (FRAME.y2 - FRAME.y1) / GRID.rows;
  for (let k = 0; k <= GRID.cols; k++) {
    const x = FRAME.x1 + k * cw;
    if (k > 0 && k < GRID.cols) {
      p.push(line(x, FRAME.y1, x, FRAME.y1 + 3, 'GRID'), line(x, FRAME.y2 - 3, x, FRAME.y2, 'GRID'));
    }
    if (k < GRID.cols) {
      const label = String(k + 1);
      p.push(text(x + cw / 2, 7.4, label, 2.8, { anchor: 'middle', layer: 'GRID' }), text(x + cw / 2, 294.6, label, 2.8, { anchor: 'middle', layer: 'GRID' }));
    }
  }
  for (let k = 0; k <= GRID.rows; k++) {
    const y = FRAME.y1 + k * rh;
    if (k > 0 && k < GRID.rows) {
      p.push(line(FRAME.x1, y, FRAME.x1 + 3, y, 'GRID'), line(FRAME.x2 - 3, y, FRAME.x2, y, 'GRID'));
    }
    if (k < GRID.rows) {
      const label = String.fromCharCode(65 + k);
      p.push(text(16.2, y + rh / 2 + 1, label, 2.8, { anchor: 'middle', layer: 'GRID' }), text(414.2, y + rh / 2 + 1, label, 2.8, { anchor: 'middle', layer: 'GRID' }));
    }
  }
  return p;
}

/** ISO 5456-2 first-angle projection symbol: truncated cone beside its end view (circles on the right). */
function firstAngleSymbol(x: number, y: number): Prim[] {
  return [
    { t: 'poly', pts: [[x, y - 3], [x + 6, y - 1.6], [x + 6, y + 1.6], [x, y + 3]], closed: true, fill: 'none', style: 'thin', layer: 'BORDER' },
    { t: 'line', x1: x - 1, y1: y, x2: x + 7.2, y2: y, style: 'centre', layer: 'CENTRE' },
    { t: 'circle', cx: x + 11, cy: y, r: 3, fill: 'none', style: 'thin', layer: 'BORDER' },
    { t: 'circle', cx: x + 11, cy: y, r: 1.5, fill: 'none', style: 'thin', layer: 'BORDER' },
    { t: 'line', x1: x + 6.5, y1: y, x2: x + 15, y2: y, style: 'centre', layer: 'CENTRE' },
  ];
}

function titleBlock(m: CraneModel, meta: SheetMeta, main: number, end: number): Prim[] {
  const i = m.inputs;
  const p: Prim[] = [];
  p.push({ t: 'rect', x: TB.x1, y: TB.y1, w: TB.x2 - TB.x1, h: TB.y2 - TB.y1, fill: 'none', style: 'visible', layer: 'BORDER' });
  for (const y of [242, 252, 263, 274]) p.push(line(TB.x1, y, TB.x2, y));
  p.push(text(TB.x1 + 3, 239.2, 'OVERHEAD CRANE · GENERAL ARRANGEMENT', 4.2, { bold: true }));
  p.push(text(TB.x1 + 3, 249.2, clip(meta.name, 44), 3.6, { bold: true }));
  p.push(text(TB.x2 - 3, 249.2, clip(i.customer ? `CUSTOMER: ${i.customer}` : '', 34), 2.6, { anchor: 'end' }));

  const row = (y0: number, y1: number, cells: [string, string][], widths: number[]): void => {
    let x = TB.x1;
    cells.forEach(([label, value], k) => {
      if (k > 0) p.push(line(x, y0, x, y1));
      p.push(text(x + 2, y0 + 3.1, label, 2, {}));
      p.push(text(x + 2, y1 - 1.8, value, 3, { bold: true }));
      x += widths[k] ?? 0;
    });
  };
  const W4 = (TB.x2 - TB.x1) / 4;
  row(252, 263, [['DOCUMENT NO.', i.drawingNo || '-'], ['DOCUMENT TYPE', 'General arrangement'], ['STATUS', STATUS_LABEL[i.status]], ['REVISION', `v${meta.revision}`]], [W4, W4, W4, W4]);
  row(263, 274, [['DATE', meta.date || 'n/a'], ['SCALE', `1:${main}${end !== main ? ` / A-A 1:${end}` : ''}`], ['PROJECTION', ''], ['SHEET · UNITS', '1/1 · A3 · mm']], [W4, W4, W4, W4]);
  p.push(...firstAngleSymbol(TB.x1 + 2 * W4 + 16, 270.3));
  p.push(text(TB.x1 + 3, 279.6, 'OWNER: MODERN CRANE CO', 3.2, { bold: true }));
  p.push(text(TB.x2 - 3, 279.6, CRANE_TYPE_LABEL[m.type].toUpperCase(), 2.4, { anchor: 'end' }));
  p.push(text(TB.x1 + 3, 284.6, 'GENERATED DRAWING · NOT FOR FABRICATION', 3, { bold: true }));
  return p;
}

function technicalTable(m: CraneModel): Prim[] {
  const p: Prim[] = [];
  const x0 = RIGHT.x1;
  const x1 = RIGHT.x2;
  const y0 = RIGHT.techY + 4;
  p.push(text(x0, y0, 'TECHNICAL DATA', 3.6, { bold: true }));
  p.push(line(x0, y0 + 1.4, x1, y0 + 1.4));
  const valueX = x0 + 56;
  technicalRows(m).forEach((r, k) => {
    const y = y0 + 6 + k * 3.95;
    p.push(text(x0, y, r.label, 2.3));
    const labelEnd = x0 + r.label.length * 2.3 * 0.58 + 1.2;
    p.push(line(labelEnd, y - 0.4, valueX - 1.2, y - 0.4, 'THIN', 'ghost'));
    p.push(text(valueX, y, r.value, 2.5, { bold: true, ...(r.estimate ? { italic: true, est: true } : {}) }));
  });
  return p;
}

function notesBlock(m: CraneModel): Prim[] {
  const i = m.inputs;
  const lines = [
    'DIMENSIONS IN MM. VALUES MARKED * ARE ESTIMATES (DASHED DIMENSION LINES, ITALIC).',
    'TOLERANCES ACC. TO ISO/FEM STANDARD.',
    ...(i.endStopNote ? ['CRANE END STOP SUPPLIED BY CUSTOMER.'] : []),
    `BRIDGE PAINT: ${i.paintColour || 'TBC'}.`,
    'DRAWN TO SCALE, EACH VIEW AT THE SCALE STATED UNDER IT. NOT FOR FABRICATION.',
  ];
  const p: Prim[] = [text(24, 256.5, 'GENERAL NOTES', 3, { bold: true }), line(24, 257.6, 226, 257.6)];
  lines.forEach((l, k) => p.push(text(24, 261.4 + k * 3.7, `${k + 1}. ${l}`, 2.3)));
  return p;
}

function statusStamp(m: CraneModel): Prim[] {
  return [
    { t: 'rect', x: STAMP.x1, y: STAMP.y1, w: STAMP.x2 - STAMP.x1, h: STAMP.y2 - STAMP.y1, fill: 'none', style: 'visible', layer: 'BORDER' },
    text(402.6, (STAMP.y1 + STAMP.y2) / 2, STATUS_STAMP[m.inputs.status], 3.2, { anchor: 'middle', rot: 90, bold: true }),
  ];
}

export function buildScene(m: CraneModel, meta: SheetMeta): Scene {
  const { main, end, front, plan, endView } = chooseScales(m);
  const prims: Prim[] = [];
  prims.push({ t: 'rect', x: 0, y: 0, w: SHEET_W, h: SHEET_H, fill: 'none', style: 'thin', layer: 'BORDER' });
  prims.push({ t: 'rect', x: FRAME.x1, y: FRAME.y1, w: FRAME.x2 - FRAME.x1, h: FRAME.y2 - FRAME.y1, fill: 'none', style: 'border', layer: 'BORDER' });

  // front and plan share the x origin so they stay aligned (first-angle projection)
  const dx = AREA.x1 - Math.min(front.box.x1, plan.box.x1);
  const f = shift(front, 'front', dx, AREA.y1 - front.box.y1);
  const pl = shift(plan, 'plan', dx, f.box.y2 + GAP - plan.box.y1);
  const en = shift(endView, 'end', RIGHT.x2 - endView.box.x2, AREA.y1 - endView.box.y1);
  const views: ViewInfo[] = [
    { id: 'front', title: 'FRONT ELEVATION', scale: main, box: f.box },
    { id: 'plan', title: 'PLAN', scale: main, box: pl.box },
    { id: 'end', title: 'SECTION A-A', scale: end, box: en.box },
  ];
  prims.push(...f.prims, ...pl.prims, ...en.prims, ...technicalTable(m), ...notesBlock(m), ...statusStamp(m), ...titleBlock(m, meta, main, end), ...gridMarks());
  return { width: SHEET_W, height: SHEET_H, prims, views, sheetScale: main, title: meta.name };
}
