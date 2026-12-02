import { Router, type Request } from 'express';
import type { Prisma } from '@prisma/client';
import {
  ENGINE_VERSION,
  NAME_MAX,
  SCHEMA_VERSION,
  analyze,
  cleanSingleLine,
  designCreateSchema,
  designUpdateSchema,
  evaluateDesign,
  listQuerySchema,
  migrateInputs,
  type CheckResult,
  type CraneInputs,
  type Issue,
} from '@crane/shared';
import { z } from 'zod';
import type { Db } from '../db';
import { ApiError } from '../errors';
import { assertFormat, renderExport } from '../export';
import { asyncHandler } from '../http';
import { parse, requireValidDesign, type ValidAnalysis } from '../validate';

const LATEST = { versions: { orderBy: { n: 'desc' }, take: 1 } } as const;
type Row = Prisma.DesignGetPayload<{ include: typeof LATEST }>;

/** Inputs of a stored version in the current shape (older shapes are upgraded on read). */
const currentInputs = (schemaVersion: number, raw: unknown): CraneInputs => migrateInputs(raw, schemaVersion) as CraneInputs;

function dto(d: Row) {
  const v = d.versions[0];
  if (!v) throw new ApiError(500, 'internal_error', 'Design has no versions.');
  return {
    id: d.id,
    name: d.name,
    notes: d.notes,
    craneType: d.craneType,
    capacityT: d.capacityT,
    spanM: d.spanM,
    inputs: currentInputs(v.schemaVersion, v.inputs),
    schemaVersion: v.schemaVersion,
    version: d.currentVersion,
    createdAt: d.createdAt.toISOString(),
    updatedAt: d.updatedAt.toISOString(),
  };
}

const isoDate = (d: Date): string => d.toISOString().slice(0, 10);
const restoreSchema = z.object({ expectedVersion: z.number().int().min(1) }).strict();

/** The fields a version row needs: validated inputs plus the checks as they were at save time. */
const snapshot = (a: ValidAnalysis, note: string) => ({
  schemaVersion: SCHEMA_VERSION,
  engineVersion: ENGINE_VERSION,
  inputs: a.inputs as unknown as Prisma.InputJsonValue,
  checks: evaluateDesign(a.model) as unknown as Prisma.InputJsonValue,
  note,
});

export function designsRouter(db: Db): Router {
  const r = Router();

  const userId = (req: Request): string => {
    if (!req.user) throw new ApiError(401, 'unauthenticated', 'Sign in to continue.');
    return req.user.id;
  };

  /** 404 when the id does not exist, 403 when it belongs to someone else (ids are unguessable cuids). */
  const loadOwned = async (req: Request): Promise<Row> => {
    const id = String(req.params.id ?? '');
    const design = id.length > 0 && id.length <= 40 ? await db.design.findUnique({ where: { id }, include: LATEST }) : null;
    if (!design) throw new ApiError(404, 'not_found', 'That design does not exist.');
    if (design.userId !== userId(req)) throw new ApiError(403, 'forbidden', 'That design belongs to another account.');
    return design;
  };

  /** Atomic compare-and-set on the version the client last saw; inserts version expected + 1. */
  const saveNewVersion = async (existing: Row, expected: number, data: { name: string; notes: string; analysis: ValidAnalysis; note: string }): Promise<Row> => {
    const saved = await db.$transaction(async (tx) => {
      const res = await tx.design.updateMany({
        where: { id: existing.id, userId: existing.userId, currentVersion: expected },
        data: { name: data.name, notes: data.notes, craneType: data.analysis.inputs.craneType, capacityT: data.analysis.inputs.capacityT, spanM: data.analysis.inputs.spanM, currentVersion: { increment: 1 } },
      });
      if (res.count === 0) return null;
      await tx.designVersion.create({ data: { designId: existing.id, n: expected + 1, ...snapshot(data.analysis, data.note) } });
      return tx.design.findUniqueOrThrow({ where: { id: existing.id }, include: LATEST });
    });
    if (saved) return saved;
    const current = await db.design.findUnique({ where: { id: existing.id }, include: LATEST });
    if (!current) throw new ApiError(404, 'not_found', 'That design was deleted.');
    throw new ApiError(409, 'version_conflict', 'This design was changed somewhere else since you opened it.', undefined, { current: dto(current), yourVersion: expected });
  };

  r.get(
    '/',
    asyncHandler(async (req, res) => {
      const q = parse(listQuerySchema, req.query);
      const search = q.q?.trim();
      const where: Prisma.DesignWhereInput = {
        userId: userId(req),
        ...(search ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { notes: { contains: search, mode: 'insensitive' } }] } : {}),
      };
      const [total, rows] = await Promise.all([
        db.design.count({ where }),
        db.design.findMany({ where, include: LATEST, orderBy: [{ [q.sort]: q.order }, { id: 'asc' }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
      ]);
      res.json({ items: rows.map(dto), page: q.page, pageSize: q.pageSize, total, totalPages: Math.max(1, Math.ceil(total / q.pageSize)) });
    }),
  );

  r.post(
    '/',
    asyncHandler(async (req, res) => {
      const body = parse(designCreateSchema, req.body);
      const { analysis, warnings } = requireValidDesign(body.inputs);
      const created = await db.design.create({
        data: {
          userId: userId(req),
          name: body.name,
          notes: body.notes,
          craneType: analysis.inputs.craneType,
          capacityT: analysis.inputs.capacityT,
          spanM: analysis.inputs.spanM,
          currentVersion: 1,
          versions: { create: { n: 1, ...snapshot(analysis, 'Created') } },
        },
        include: LATEST,
      });
      res.status(201).json({ design: dto(created), warnings });
    }),
  );

  r.get(
    '/:id',
    asyncHandler(async (req, res) => {
      const design = await loadOwned(req);
      const v = design.versions[0]!;
      // Re-validate on read: rules may have changed since the version was saved.
      const issues: Issue[] = analyze(currentInputs(v.schemaVersion, v.inputs)).issues;
      res.json({ design: dto(design), issues, checks: v.checks as unknown as CheckResult[], engineVersion: v.engineVersion });
    }),
  );

  r.put(
    '/:id',
    asyncHandler(async (req, res) => {
      const existing = await loadOwned(req);
      const body = parse(designUpdateSchema, req.body);
      const { analysis, warnings } = requireValidDesign(body.inputs);
      const saved = await saveNewVersion(existing, body.expectedVersion, { name: body.name, notes: body.notes, analysis, note: body.note ?? '' });
      res.json({ design: dto(saved), warnings });
    }),
  );

  r.get(
    '/:id/versions',
    asyncHandler(async (req, res) => {
      const design = await loadOwned(req);
      const rows = await db.designVersion.findMany({ where: { designId: design.id }, orderBy: { n: 'desc' }, take: 200 });
      res.json({
        items: rows.map((v) => {
          const inputs = currentInputs(v.schemaVersion, v.inputs);
          return { n: v.n, note: v.note ?? '', createdAt: v.createdAt.toISOString(), capacityT: inputs.capacityT, spanM: inputs.spanM, schemaVersion: v.schemaVersion, engineVersion: v.engineVersion, current: v.n === design.currentVersion };
        }),
      });
    }),
  );

  r.get(
    '/:id/versions/:n',
    asyncHandler(async (req, res) => {
      const design = await loadOwned(req);
      const n = Number(req.params.n);
      const v = Number.isInteger(n) && n >= 1 ? await db.designVersion.findUnique({ where: { designId_n: { designId: design.id, n } } }) : null;
      if (!v) throw new ApiError(404, 'not_found', 'That version does not exist.');
      res.json({ version: { n: v.n, note: v.note ?? '', createdAt: v.createdAt.toISOString(), schemaVersion: v.schemaVersion, engineVersion: v.engineVersion, inputs: currentInputs(v.schemaVersion, v.inputs), checks: v.checks as unknown as CheckResult[] } });
    }),
  );

  /** Restoring never rewrites history: it saves a copy of the old version as the newest one. */
  r.post(
    '/:id/versions/:n/restore',
    asyncHandler(async (req, res) => {
      const existing = await loadOwned(req);
      const { expectedVersion } = parse(restoreSchema, req.body);
      const n = Number(req.params.n);
      const old = Number.isInteger(n) && n >= 1 ? await db.designVersion.findUnique({ where: { designId_n: { designId: existing.id, n } } }) : null;
      if (!old) throw new ApiError(404, 'not_found', 'That version does not exist.');
      const { analysis, warnings } = requireValidDesign(currentInputs(old.schemaVersion, old.inputs));
      const saved = await saveNewVersion(existing, expectedVersion, { name: existing.name, notes: existing.notes, analysis, note: `Restored from v${n}` });
      res.json({ design: dto(saved), warnings });
    }),
  );

  r.post(
    '/:id/duplicate',
    asyncHandler(async (req, res) => {
      const src = await loadOwned(req);
      const v = src.versions[0]!;
      const { analysis } = requireValidDesign(currentInputs(v.schemaVersion, v.inputs));
      const copy = await db.design.create({
        data: {
          userId: src.userId,
          name: cleanSingleLine(`Copy of ${src.name}`).slice(0, NAME_MAX),
          notes: src.notes,
          craneType: src.craneType,
          capacityT: src.capacityT,
          spanM: src.spanM,
          currentVersion: 1,
          versions: { create: { n: 1, ...snapshot(analysis, `Copied from "${src.name}" v${src.currentVersion}`.slice(0, 140)) } },
        },
        include: LATEST,
      });
      res.status(201).json({ design: dto(copy), warnings: [] });
    }),
  );

  r.delete(
    '/:id',
    asyncHandler(async (req, res) => {
      const design = await loadOwned(req);
      await db.design.deleteMany({ where: { id: design.id, userId: design.userId } });
      res.status(204).end();
    }),
  );

  r.get(
    '/:id/export/:format',
    asyncHandler(async (req, res) => {
      const format = assertFormat(String(req.params.format));
      const design = await loadOwned(req);
      const v = design.versions[0]!;
      const { analysis } = requireValidDesign(currentInputs(v.schemaVersion, v.inputs));
      const out = await renderExport(format, { model: analysis.model, name: design.name, revision: design.currentVersion, date: isoDate(design.updatedAt) });
      res.setHeader('Content-Type', out.contentType);
      res.setHeader('Content-Disposition', `attachment; filename="${out.filename}"`);
      res.send(out.body);
    }),
  );

  return r;
}
