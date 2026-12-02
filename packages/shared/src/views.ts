import { layoutDimensions, type DimReq } from './dimensions';
import type { CraneModel, PartId } from './model';
import { primBox, textBox, unionBox, type Box, type Fill, type LineStyle, type Prim, type TextPrim } from './scene';

/**
 * The three orthographic views, drawn in local paper millimetres (origin arbitrary, y down).
 * Projection: first angle (plan under the front elevation, view from the left to its right).
 * Outlines are schematic; every printed number comes from the CraneModel.
 */

export interface ViewResult {
  prims: Prim[];
  box: Box;
}

const LAYER: Record<LineStyle, string> = {
  visible: 'OUTLINE', thin: 'THIN', hidden: 'HIDDEN', centre: 'CENTRE', ghost: 'GHOST', dim: 'DIM', dimEst: 'DIM_EST', border: 'BORDER',
};

class ViewBuilder {
  readonly prims: Prim[] = [];
  /** @param up true for elevations (model v = z points up the page), false for the plan. */
  constructor(readonly scale: number, private readonly up: boolean) {}

  X(u: number): number {
    return u / this.scale;
  }
  Y(v: number): number {
    return (this.up ? -v : v) / this.scale;
  }

  line(u1: number, v1: number, u2: number, v2: number, style: LineStyle, part?: PartId): void {
    this.prims.push({ t: 'line', x1: this.X(u1), y1: this.Y(v1), x2: this.X(u2), y2: this.Y(v2), style, layer: LAYER[style], ...(part ? { part } : {}) });
  }

  rect(u1: number, v1: number, u2: number, v2: number, style: LineStyle, fill: Fill, part?: PartId): void {
    const xa = this.X(Math.min(u1, u2));
    const xb = this.X(Math.max(u1, u2));
    const ya = this.Y(v1);
    const yb = this.Y(v2);
    this.prims.push({ t: 'rect', x: xa, y: Math.min(ya, yb), w: xb - xa, h: Math.abs(yb - ya), fill, style, layer: LAYER[style], ...(part ? { part } : {}) });
  }

  circle(u: number, v: number, r: number, style: LineStyle, fill: Fill, part?: PartId): void {
    this.prims.push({ t: 'circle', cx: this.X(u), cy: this.Y(v), r: r / this.scale, fill, style, layer: LAYER[style], ...(part ? { part } : {}) });
  }

  poly(pts: [number, number][], style: LineStyle, part?: PartId): void {
    this.prims.push({ t: 'poly', pts: pts.map(([u, v]) => [this.X(u), this.Y(v)] as [number, number]), closed: false, fill: 'none', style, layer: LAYER[style], ...(part ? { part } : {}) });
  }

  /** Filled arrowhead (paper mm) with its tip at model point (u, v) pointing along paper direction (dx, dy). */
  arrow(u: number, v: number, dx: number, dy: number, part?: PartId): void {
    const tx = this.X(u);
    const ty = this.Y(v);
    const bx = tx - dx * 3;
    const by = ty - dy * 3;
    this.prims.push({ t: 'poly', pts: [[tx, ty], [bx - dy * 0.9, by + dx * 0.9], [bx + dy * 0.9, by - dx * 0.9]], closed: true, fill: 'solid', style: 'dim', layer: 'DIM', ...(part ? { part } : {}) });
  }

  /** Text anchored at a model point; size in paper mm. */
  text(u: number, v: number, s: string, size: number, o: Partial<TextPrim> = {}): void {
    this.prims.push({ t: 'text', x: this.X(u), y: this.Y(v), text: s, size, anchor: 'middle', style: 'dim', layer: 'TEXT', ...o });
  }

  /** 45° hatch inside a model-space rectangle, spacing in paper mm (sectioned building walls). */
  hatchRect(u1: number, v1: number, u2: number, v2: number, part?: PartId): void {
    const x1 = this.X(Math.min(u1, u2));
    const x2 = this.X(Math.max(u1, u2));
    const ya = this.Y(v1);
    const yb = this.Y(v2);
    const y1 = Math.min(ya, yb);
    const y2 = Math.max(ya, yb);
    const w = x2 - x1;
    const h = y2 - y1;
    for (let k = -h; k < w; k += 2.2) {
      const t0 = Math.max(0, -k);
      const t1 = Math.min(h, w - k);
      if (t1 - t0 < 0.4) continue;
      this.prims.push({ t: 'line', x1: x1 + k + t0, y1: y2 - t0, x2: x1 + k + t1, y2: y2 - t1, style: 'thin', layer: 'THIN', ...(part ? { part } : {}) });
    }
  }

  box(): Box {
    return unionBox(this.prims.map(primBox));
  }
}

const isEst = (m: CraneModel, key: string): boolean => m.dims.find((d) => d.key === key)?.status === 'estimate';

/** Hook ring, optionally with a small block above it. */
function hook(b: ViewBuilder, u: number, v: number, r: number, block: boolean, style: LineStyle): void {
  b.circle(u, v, r, style, 'none', 'hook');
  if (block) {
    b.rect(u - r, v + 1.05 * r, u + r, v + 2.05 * r, style, 'light', 'hook');
    b.line(u, v + r, u, v + 1.05 * r, style, 'hook');
  }
}

const hookRadius = (m: CraneModel): number => Math.min(450, 60 + 8 * m.capacityT);
const wheelWidth = (m: CraneModel): number => Math.round(0.45 * m.wheelDia);
const beamDepth = (m: CraneModel): number => Math.max(400, Math.round(1.6 * m.wheelDia));
const WALL_T = 300;

function finish(b: ViewBuilder, dims: DimReq[], title: string, scaleLabel: string): ViewResult {
  const geo = b.box();
  const avoid = b.prims.filter((p): p is TextPrim => p.t === 'text').map(textBox);
  const prims = [...b.prims, ...layoutDimensions(dims, geo, avoid)];
  const all = unionBox(prims.map(primBox));
  const cx = (geo.x1 + geo.x2) / 2;
  prims.push({ t: 'text', x: cx, y: all.y2 + 6, text: `${title}   ${scaleLabel}`, size: 3.5, anchor: 'middle', bold: true, style: 'dim', layer: 'TEXT' });
  return { prims, box: unionBox(prims.map(primBox)) };
}

export function buildFront(m: CraneModel, scale: number): ViewResult {
  const b = new ViewBuilder(scale, true);
  const S = m.spanMm;
  const e = m.endOverhang;
  const rh = m.rail.height;
  const hw = m.rail.headWidth;
  const zb = m.girderBottomZ;
  const zt = m.girderTopZ;
  const beamBot = -rh - beamDepth(m);
  const ecBot = -Math.round(0.1 * m.wheelDia);
  const ecTop = Math.round(1.15 * m.wheelDia);
  const r = hookRadius(m);
  const xt = m.trolleyX;
  const aL = m.hookApproachL;
  const aR = m.hookApproachR;
  const wc = m.wallClearance;
  const fl = m.floorZ;
  const wallTop = m.headroom + 800;
  const hl = m.hoistLengthX;

  // building: hatched walls, floor line with ticks, runway brackets
  b.hatchRect(-wc - WALL_T, fl, -wc, wallTop, 'building');
  b.hatchRect(S + wc, fl, S + wc + WALL_T, wallTop, 'building');
  b.rect(-wc - WALL_T, fl, -wc, wallTop, 'thin', 'none', 'building');
  b.rect(S + wc, fl, S + wc + WALL_T, wallTop, 'thin', 'none', 'building');
  const fl0 = -wc - WALL_T - 700;
  const fl1 = S + wc + WALL_T + 700;
  b.line(fl0, fl, fl1, fl, 'visible', 'floor');
  const tick = 2 * scale;
  for (let u = fl0; u < fl1; u += 2.5 * scale) b.line(u, fl, u - tick, fl - tick, 'thin', 'floor');
  b.text(S - 2500, fl + 1.2 * scale, 'Floor ±0', 2.8, { anchor: 'end', part: 'floor' });

  // runway beams, brackets and rails at both ends
  for (const x of [0, S]) {
    const wallFace = x === 0 ? -wc : S + wc;
    b.rect(Math.min(wallFace, x), beamBot - 300, Math.max(wallFace, x), beamBot, 'thin', 'none', 'building');
    b.rect(x - e, beamBot, x + e, -rh, 'visible', 'paper', 'rail');
    b.rect(x - hw / 2, -rh, x + hw / 2, 0, 'visible', 'light', 'rail');
  }

  // girder first, then end carriages over its ends
  b.rect(-e, zb, S + e, zt, 'visible', 'paper', 'girder');
  b.text(S * 0.3, (zb + zt) / 2 - 150, `${m.capacityT}t`, 3.5, { part: 'girder', bold: true });
  for (const x of [0, S]) {
    b.rect(x - e, ecBot, x + e, ecTop, 'visible', 'paper', 'end-carriage');
    b.rect(x - wheelWidth(m) / 2, 0, x + wheelWidth(m) / 2, m.wheelDia, 'hidden', 'none', 'wheel');
  }

  // underhung hoist, rope and hooks (highest and lowest position)
  b.rect(xt - hl / 2, zb - m.hoistBodyHeight, xt + hl / 2, zb, 'visible', 'light', 'hoist');
  b.rect(xt - 0.3 * hl, zb - m.hoistBodyHeight + 60, xt + 0.3 * hl, zb - 60, 'thin', 'none', 'hoist');
  const blockTop = m.hookHighZ + 2.05 * r;
  if (zb - m.hoistBodyHeight > blockTop) b.line(xt, zb - m.hoistBodyHeight, xt, blockTop, 'thin', 'hook');
  hook(b, xt, m.hookHighZ, r, true, 'visible');
  b.line(xt, m.hookHighZ - r, xt, m.hookLowZ + 2.05 * r, 'thin', 'hook');
  hook(b, xt, m.hookLowZ + r, r, true, 'visible');

  // pendant on a cable near the left end
  const px = Math.max(1800, aL + 700);
  const pz = fl + m.pendantHeight;
  b.line(px, zb - 60, px, pz + 280, 'thin', 'pendant');
  b.rect(px - 90, pz, px + 90, pz + 280, 'visible', 'light', 'pendant');

  // hook approach limits (ghost hooks) and rail centre lines
  for (const x of [aL, S - aR]) {
    b.circle(x, m.hookHighZ, r, 'ghost', 'none', 'hook');
    b.line(x, m.hookHighZ - r, x, fl - 400, 'centre', 'hook');
  }
  for (const x of [0, S]) b.line(x, zt + 300, x, fl - 400, 'centre', 'rail');

  // section A-A cutting plane near the left end carriage (the end view looks toward the left)
  const cx = Math.max(2600, aL + 1700);
  b.line(cx, zt + 500, cx, zb - 500, 'centre', 'crane');
  b.arrow(cx - 500, zt + 500, -1, 0, 'crane');
  b.line(cx, zt + 500, cx - 500, zt + 500, 'visible', 'crane');
  b.arrow(cx - 500, zb - 500, -1, 0, 'crane');
  b.line(cx, zb - 500, cx - 500, zb - 500, 'visible', 'crane');
  b.text(cx, zt + 500 + 2.2 * scale, 'A', 3.5, { bold: true });
  b.text(cx, zb - 500 - 1.2 * scale, 'A', 3.5, { bold: true });

  // dimensions
  const X = (u: number): number => b.X(u);
  const Y = (v: number): number => b.Y(v);
  const dims: DimReq[] = [];
  const topFrom = Y(Math.max(zt, ecTop));
  dims.push(
    { key: 'span', axis: 'h', a: X(0), b: X(S), from1: topFrom, from2: topFrom, side: 'top', value: S, est: false, part: 'crane' },
    { key: 'overallLength', axis: 'h', a: X(-e), b: X(S + e), from1: topFrom, from2: topFrom, side: 'top', value: m.overallLength, est: isEst(m, 'overallLength'), part: 'end-carriage' },
    { key: 'buildingWidth', axis: 'h', a: X(-wc), b: X(S + wc), from1: topFrom, from2: topFrom, side: 'top', value: m.buildingWidth, est: isEst(m, 'buildingWidth'), part: 'building' },
    { key: 'wallClearance', axis: 'h', a: X(-wc), b: X(0), from1: topFrom, from2: topFrom, side: 'top', value: wc, est: false, part: 'building', prefix: 'Min.' },
    { key: 'wallClearance', axis: 'h', a: X(S), b: X(S + wc), from1: topFrom, from2: topFrom, side: 'top', value: wc, est: false, part: 'building', prefix: 'Min.' },
  );
  const xr = X(S + e);
  const fHook = X(xt + r);
  dims.push(
    { key: 'girderDepth', axis: 'v', a: Y(zt), b: Y(zb), from1: xr, from2: xr, side: 'right', value: m.girderDepth, est: isEst(m, 'girderDepth'), part: 'girder' },
    { key: 'headroom', axis: 'v', a: Y(m.headroom), b: Y(0), from1: xr, from2: X(S + hw / 2), side: 'right', value: m.headroom, est: isEst(m, 'headroom'), part: 'crane' },
    { key: 'hookOffset', axis: 'v', a: Y(0), b: Y(m.hookHighZ), from1: X(S + hw / 2), from2: fHook, side: 'right', value: -m.hookHighZ, est: isEst(m, 'hookOffset'), part: 'hook' },
    { key: 'liftHeight', axis: 'v', a: Y(m.hookHighZ), b: Y(m.hookLowZ), from1: fHook, from2: fHook, side: 'right', value: m.liftMm, est: false, part: 'hook' },
    { key: 'railHeight', axis: 'v', a: Y(0), b: Y(fl), from1: X(S + hw / 2), from2: xr, side: 'right', value: m.railHeightAboveFloor, est: isEst(m, 'railHeight'), part: 'floor' },
    { key: 'pendantHeight', axis: 'v', a: Y(pz), b: Y(fl), from1: X(px - 90), from2: X(px - 90), side: 'left', value: m.pendantHeight, est: false, part: 'pendant' },
  );
  const fy = Y(fl);
  dims.push(
    { key: 'hookApproachL', axis: 'h', a: X(0), b: X(aL), from1: fy, from2: fy, side: 'bottom', value: aL, est: isEst(m, 'hookApproachL'), part: 'hook', prefix: 'Min.' },
    { key: 'hookApproachR', axis: 'h', a: X(S - aR), b: X(S), from1: fy, from2: fy, side: 'bottom', value: aR, est: isEst(m, 'hookApproachR'), part: 'hook', prefix: 'Min.' },
  );
  return finish(b, dims, 'FRONT ELEVATION', `1:${scale}`);
}

export function buildEnd(m: CraneModel, scale: number): ViewResult {
  const b = new ViewBuilder(scale, true);
  const B = m.overallWidth;
  const W = m.wheelbase;
  const D = m.wheelDia;
  const rh = m.rail.height;
  const zb = m.girderBottomZ;
  const zt = m.girderTopZ;
  const r = hookRadius(m);
  const bw = m.girderWidth;
  const strip = B / 2 + 600;

  // runway rail and beam flange seen lengthwise
  b.rect(-strip, -rh - 120, strip, -rh, 'visible', 'paper', 'rail');
  b.rect(-strip, -rh, strip, 0, 'visible', 'light', 'rail');

  // end carriage beam, wheels
  b.rect(-B / 2, D / 2 - 0.28 * D, B / 2, D / 2 + 0.28 * D, 'visible', 'paper', 'end-carriage');
  const wheelYs = m.wheelsPerEnd === 2 ? [-W / 2, W / 2] : [-W / 2, -W / 2 + m.bogiePitch, W / 2 - m.bogiePitch, W / 2];
  for (const y of wheelYs) {
    b.circle(y, D / 2, D / 2, 'visible', 'paper', 'wheel');
    b.circle(y, D / 2, 0.12 * D, 'thin', 'none', 'wheel');
  }

  // girder section, underhung hoist and hook
  b.rect(-bw / 2, zb, bw / 2, zt, 'visible', 'paper', 'girder');
  const hy = m.hoistWidthY / 2;
  b.rect(-hy, zb - m.hoistBodyHeight, hy, zb, 'visible', 'light', 'hoist');
  b.rect(-0.55 * hy, zb - m.hoistBodyHeight + 60, 0.55 * hy, zb - 60, 'thin', 'none', 'hoist');
  const blockTop = m.hookHighZ + 2.05 * r;
  if (zb - m.hoistBodyHeight > blockTop) b.line(0, zb - m.hoistBodyHeight, 0, blockTop, 'thin', 'hook');
  hook(b, 0, m.hookHighZ, r, true, 'visible');
  b.line(0, zt + 300, 0, m.hookHighZ - 2 * r, 'centre', 'crane');

  // dimensions
  const X = (u: number): number => b.X(u);
  const Y = (v: number): number => b.Y(v);
  const y0 = Y(0);
  const dims: DimReq[] = [
    { key: 'wheelbase', axis: 'h', a: X(-W / 2), b: X(W / 2), from1: y0, from2: y0, side: 'bottom', value: W, est: isEst(m, 'wheelbase'), part: 'end-carriage' },
    { key: 'overallWidth', axis: 'h', a: X(-B / 2), b: X(B / 2), from1: y0, from2: y0, side: 'bottom', value: B, est: isEst(m, 'overallWidth'), part: 'end-carriage' },
  ];
  const gx = X(bw / 2);
  dims.push({ key: 'girderDepth', axis: 'v', a: Y(zt), b: Y(zb), from1: gx, from2: gx, side: 'right', value: m.girderDepth, est: isEst(m, 'girderDepth'), part: 'girder' });

  // wheel diameter leader on the left wheel
  const wx = X(-W / 2);
  const wy = Y(D / 2);
  const rr = D / 2 / scale;
  const lx = wx - rr * Math.SQRT1_2;
  const ly = wy - rr * Math.SQRT1_2;
  const ex = lx - 9;
  const ey = ly - 9;
  b.prims.push({ t: 'line', x1: lx, y1: ly, x2: ex, y2: ey, style: 'dim', layer: 'DIM', part: 'wheel', dimKey: 'wheelDia' });
  b.prims.push({ t: 'line', x1: ex, y1: ey, x2: ex - 3, y2: ey, style: 'dim', layer: 'DIM', part: 'wheel', dimKey: 'wheelDia' });
  const estD = isEst(m, 'wheelDia');
  b.prims.push({ t: 'text', x: ex - 4, y: ey + 1, text: `Ø${D}${estD ? '*' : ''}`, size: 3, anchor: 'end', italic: estD, est: estD, style: 'dim', layer: 'TEXT', part: 'wheel', dimKey: 'wheelDia' });
  return finish(b, dims, 'SECTION A-A', `1:${scale}`);
}

export function buildPlan(m: CraneModel, scale: number): ViewResult {
  const b = new ViewBuilder(scale, false);
  const S = m.spanMm;
  const e = m.endOverhang;
  const B = m.overallWidth;
  const W = m.wheelbase;
  const D = m.wheelDia;
  const hw = m.rail.headWidth;
  const bw = m.girderWidth;
  const xt = m.trolleyX;
  const run = B / 2 + 700;

  // runway beams and rails with break lines
  for (const x of [0, S]) {
    b.rect(x - e, -run, x + e, run, 'thin', 'none', 'rail');
    b.line(x - hw / 2, -run, x - hw / 2, run, 'thin', 'rail');
    b.line(x + hw / 2, -run, x + hw / 2, run, 'thin', 'rail');
    for (const y of [-run, run]) b.poly([[x - e - 100, y], [x - 60, y - 120], [x + 60, y + 120], [x + e + 100, y]], 'thin', 'rail');
  }

  // girder, then end carriages over its ends
  b.rect(-e, -bw / 2, S + e, bw / 2, 'visible', 'paper', 'girder');
  const wheelYs = m.wheelsPerEnd === 2 ? [-W / 2, W / 2] : [-W / 2, -W / 2 + m.bogiePitch, W / 2 - m.bogiePitch, W / 2];
  for (const x of [0, S]) {
    b.rect(x - e, -B / 2, x + e, B / 2, 'visible', 'paper', 'end-carriage');
    for (const y of wheelYs) b.rect(x - wheelWidth(m) / 2, y - D / 2, x + wheelWidth(m) / 2, y + D / 2, 'thin', 'none', 'wheel');
  }

  // trolley and hook position
  const hl = m.hoistLengthX;
  const hy = m.hoistWidthY / 2;
  b.rect(xt - hl / 2, -hy, xt + hl / 2, hy, 'visible', 'light', 'hoist');
  b.rect(xt - 0.3 * hl, -0.55 * hy, xt + 0.3 * hl, 0.55 * hy, 'thin', 'none', 'hoist');
  b.line(xt - 350, 0, xt + 350, 0, 'centre', 'hook');
  b.line(xt, -350, xt, 350, 'centre', 'hook');

  // centre lines
  for (const x of [0, S]) b.line(x, -B / 2 - 400, x, B / 2 + 400, 'centre', 'rail');
  b.line(-e - 300, 0, S + e + 300, 0, 'centre', 'girder');

  // maximum static wheel load callout on the right end carriage
  const calloutV = -(run + 900);
  const estLoad = isEst(m, 'wheelLoad');
  b.line(S, -W / 2, S - 800, calloutV + 120, 'dim', 'wheel');
  b.line(S - 800, calloutV + 120, S - 3200, calloutV + 120, 'dim', 'wheel');
  b.text(S - 3300, calloutV + 120 - 0.8 * scale, 'MAX. STATIC WHEEL LOAD', 2.8, { anchor: 'end', part: 'wheel', dimKey: 'wheelLoad' });
  b.text(S - 3300, calloutV + 120 + 3.4 * scale, `${m.wheelLoadKN.toFixed(1)} kN${estLoad ? '*' : ''}`, 2.8, { anchor: 'end', part: 'wheel', dimKey: 'wheelLoad', italic: estLoad, est: estLoad });

  // dimensions
  const X = (u: number): number => b.X(u);
  const Y = (v: number): number => b.Y(v);
  const xr = X(S + e);
  const xl = X(-e);
  const yb = Y(B / 2);
  const dims: DimReq[] = [
    { key: 'overallWidth', axis: 'v', a: Y(-B / 2), b: Y(B / 2), from1: xr, from2: xr, side: 'right', value: B, est: isEst(m, 'overallWidth'), part: 'end-carriage' },
    { key: 'wheelbase', axis: 'v', a: Y(-W / 2), b: Y(W / 2), from1: xl, from2: xl, side: 'left', value: W, est: isEst(m, 'wheelbase'), part: 'end-carriage' },
    { key: 'overallLength', axis: 'h', a: X(-e), b: X(S + e), from1: yb, from2: yb, side: 'bottom', value: m.overallLength, est: isEst(m, 'overallLength'), part: 'end-carriage' },
  ];
  return finish(b, dims, 'PLAN', `1:${scale}`);
}
