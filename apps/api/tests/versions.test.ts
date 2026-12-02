import supertest from 'supertest';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import { DEFAULT_INPUTS, ENGINE_VERSION } from '@crane/shared';
import { createApp, DEFAULT_LIMITS } from '../src/app';
import { createPrisma, type Db } from '../src/db';
import { loadEnv } from '../src/env';

const API = '/api/v1';
const env = () =>
  loadEnv({ NODE_ENV: 'test', DATABASE_URL: inject('dbUrl'), JWT_SECRET: 'test-secret-test-secret-test-secret-123456', BCRYPT_COST: '4', LOG_LEVEL: 'silent', CORS_ORIGINS: 'http://localhost:5173' });
const HIGH = { login: { windowMs: 60_000, max: 10_000 }, register: { windowMs: 60_000, max: 10_000 }, heavy: { windowMs: 60_000, max: 10_000 } };

let db: Db;
let app: ReturnType<typeof createApp>;
const req = () => supertest(app);
let counter = 0;

async function signUp(): Promise<{ token: string; id: string }> {
  const r = await req().post(`${API}/auth/register`).send({ email: `v${++counter}-${Date.now()}@example.com`, password: 'correct horse battery' });
  return { token: r.body.token as string, id: r.body.user.id as string };
}
const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
const create = (token: string, body: Record<string, unknown> = {}) => req().post(`${API}/designs`).set(auth(token)).send({ name: 'History', notes: '', inputs: DEFAULT_INPUTS, ...body });
const put = (token: string, id: string, body: Record<string, unknown>) => req().put(`${API}/designs/${id}`).set(auth(token)).send(body);

beforeAll(() => {
  db = createPrisma(inject('dbUrl'));
  app = createApp({ env: env(), db, limits: HIGH });
});
afterAll(async () => {
  await db.$disconnect();
});

async function threeVersions() {
  const user = await signUp();
  const created = (await create(user.token)).body.design;
  const v2 = await put(user.token, created.id, { name: 'History', notes: '', inputs: { ...DEFAULT_INPUTS, spanM: 20 }, expectedVersion: 1, note: 'shorter span' });
  const v3 = await put(user.token, created.id, { name: 'History', notes: '', inputs: { ...DEFAULT_INPUTS, spanM: 22 }, expectedVersion: 2 });
  expect([v2.status, v3.status, v3.body.design.version]).toEqual([200, 200, 3]);
  return { user, id: created.id as string };
}

describe('versions, history and stored checks', () => {
  it('every save inserts an immutable version; the list is newest first and marks the current one', async () => {
    const { user, id } = await threeVersions();
    const r = await req().get(`${API}/designs/${id}/versions`).set(auth(user.token));
    expect(r.status).toBe(200);
    expect(r.body.items.map((v: { n: number; spanM: number; current: boolean }) => [v.n, v.spanM, v.current])).toEqual([[3, 22, true], [2, 20, false], [1, 25, false]]);
    expect(r.body.items.find((v: { n: number }) => v.n === 2).note).toBe('shorter span');
    const old = await req().get(`${API}/designs/${id}/versions/1`).set(auth(user.token));
    expect(old.body.version.inputs.spanM).toBe(25);
    expect(old.body.version.checks.length).toBeGreaterThan(3);
    expect((await req().get(`${API}/designs/${id}/versions/99`).set(auth(user.token))).status).toBe(404);
    expect((await req().get(`${API}/designs/${id}/versions/abc`).set(auth(user.token))).status).toBe(404);
  });

  it('restoring copies an old version as the newest and never rewrites history', async () => {
    const { user, id } = await threeVersions();
    const restore = (n: number, body: object) => req().post(`${API}/designs/${id}/versions/${n}/restore`).set(auth(user.token)).send(body);
    const r = await restore(1, { expectedVersion: 3 });
    expect(r.status).toBe(200);
    expect(r.body.design).toMatchObject({ version: 4, spanM: 25 });
    expect(r.body.design.inputs.spanM).toBe(25);
    const list = (await req().get(`${API}/designs/${id}/versions`).set(auth(user.token))).body.items;
    expect(list).toHaveLength(4);
    expect(list[0]).toMatchObject({ n: 4, note: 'Restored from v1', current: true });
    expect(list.find((v: { n: number }) => v.n === 3).spanM).toBe(22);
    expect((await restore(1, { expectedVersion: 3 })).status).toBe(409);
    expect((await restore(1, {})).status).toBe(400);
    expect((await restore(77, { expectedVersion: 4 })).status).toBe(404);
  });

  it("other users cannot read or restore someone's versions (403)", async () => {
    const { id } = await threeVersions();
    const other = await signUp();
    expect((await req().get(`${API}/designs/${id}/versions`).set(auth(other.token))).status).toBe(403);
    expect((await req().get(`${API}/designs/${id}/versions/1`).set(auth(other.token))).status).toBe(403);
    expect((await req().post(`${API}/designs/${id}/versions/1/restore`).set(auth(other.token)).send({ expectedVersion: 3 })).status).toBe(403);
  });

  it('stores the checks with each version (UTF-8 intact) and records the engine version', async () => {
    const user = await signUp();
    const id = (await create(user.token)).body.design.id as string;
    const r = await req().get(`${API}/designs/${id}`).set(auth(user.token));
    const ids = r.body.checks.map((c: { id: string }) => c.id);
    expect(ids).toEqual(expect.arrayContaining(['deflection-limit', 'required-stiffness', 'wheelbase', 'wheel-load', 'consider-double']));
    expect(JSON.stringify(r.body.checks)).toContain('δ');
    expect(r.body.engineVersion).toBe(ENGINE_VERSION);
    expect((await db.designVersion.findFirstOrThrow({ where: { designId: id } })).engineVersion).toBe(ENGINE_VERSION);
  });

  it('two simultaneous restores from the same version: exactly one wins', async () => {
    const { user, id } = await threeVersions();
    const go = () => req().post(`${API}/designs/${id}/versions/1/restore`).set(auth(user.token)).send({ expectedVersion: 3 });
    const results = await Promise.all([go(), go(), go()]);
    expect(results.map((x) => x.status).sort()).toEqual([200, 409, 409]);
    expect(await db.designVersion.count({ where: { designId: id } })).toBe(4);
  });

  it('upgrades a version saved in the old (v1) shape on read, and refuses an old double girder', async () => {
    const user = await signUp();
    const make = (craneType: string) =>
      db.design.create({
        data: {
          userId: user.id, name: `Old ${craneType}`, craneType, capacityT: 5, spanM: 15, currentVersion: 1,
          versions: { create: { n: 1, schemaVersion: 1, engineVersion: 1, checks: [], inputs: { craneType, capacityT: 5, dutyGroup: 4, spanM: 15, liftHeightM: 6.3, trolleyPositionPct: 50, lowHeadroomHoist: false, railType: 'auto' } } },
        },
      });
    const single = await make('single-girder');
    const r = await req().get(`${API}/designs/${single.id}`).set(auth(user.token));
    expect(r.status).toBe(200);
    expect(r.body.design.inputs).toMatchObject({ capacityT: 5, hoistGroup: 'M5', supplyVoltageV: 380, trolleyWeightT: null });
    expect(r.body.design.schemaVersion).toBe(1);
    expect(r.body.issues.filter((i: { severity: string }) => i.severity === 'error')).toEqual([]);
    expect((await req().get(`${API}/designs/${single.id}/export/svg`).set(auth(user.token))).status).toBe(200);

    const dbl = await make('double-girder');
    const rd = await req().get(`${API}/designs/${dbl.id}`).set(auth(user.token));
    expect(rd.status).toBe(200);
    expect(rd.body.issues.find((i: { path: string }) => i.path === 'craneType')).toBeTruthy();
    expect((await req().get(`${API}/designs/${dbl.id}/export/svg`).set(auth(user.token))).status).toBe(422);
  });
});

describe('Describe your crane (Tier 0) and render extras', () => {
  it('POST /design/parse needs no login and returns fields, assumptions and a message', async () => {
    const r = await req().post(`${API}/design/parse`).send({ text: 'heavy use 12.5 tonne crane, 20 m span, 8 m lift, 380 V 50 Hz' });
    expect(r.status).toBe(200);
    expect(r.body.fields).toMatchObject({ capacityT: 12.5, spanM: 20, liftHeightM: 8, dutyGroup: 6, supplyVoltageV: 380, supplyFrequencyHz: 50 });
    expect(r.body.assumed.map((a: { field: string }) => a.field)).toEqual(['dutyGroup']);
    expect(r.body.message).toMatch(/filled, 1 assumed\. Please review/);
  });

  it('rejects bad requests and never turns hostile text into values', async () => {
    for (const body of [{}, { text: '' }, { text: 5 }, { text: 'x'.repeat(501) }, { text: 'ok', extra: 1 }]) {
      expect((await req().post(`${API}/design/parse`).send(body)).status, JSON.stringify(body)).toBe(400);
    }
    const r = await req().post(`${API}/design/parse`).send({ text: "<script>alert(1)</script>'; DROP TABLE users; -- 1000 tonne" });
    expect(r.status).toBe(200);
    expect(r.body.fields).toEqual({});
    expect(r.body.message).toMatch(/Nothing recognised/);
  });

  it('is rate limited like the other stateless endpoints', async () => {
    const limited = createApp({ env: env(), db, limits: { ...DEFAULT_LIMITS, heavy: { windowMs: 60_000, max: 2 } } });
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await supertest(limited).post(`${API}/design/parse`).send({ text: '10 t' })).status);
    expect(codes).toEqual([200, 200, 429]);
  });

  it('POST /render also returns the design checks and the technical-data rows', async () => {
    const r = await req().post(`${API}/render`).send({ inputs: DEFAULT_INPUTS });
    expect(r.body.checks.map((c: { id: string }) => c.id)).toEqual(expect.arrayContaining(['required-stiffness', 'consider-double']));
    expect(r.body.checks.find((c: { id: string }) => c.id === 'consider-double').status).toBe('pass');
    expect(r.body.technical.find((t: { label: string }) => t.label === 'LOAD').value).toBe('10 t');
  });
});
