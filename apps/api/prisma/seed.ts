/**
 * Seeds the demo account and three realistic designs. Safe to re-run: it resets the demo user's designs.
 * Credentials come from @crane/shared so the login page and the seed always agree.
 */
import { PrismaClient, type Prisma } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { existsSync } from 'node:fs';
import { DEMO_USER, ENGINE_VERSION, PRESETS, SCHEMA_VERSION, analyze, evaluateDesign } from '@crane/shared';
import { withPoolDefaults } from '../src/db';

if (existsSync('.env')) process.loadEnvFile('.env');

const SEEDS: { name: string; notes: string; preset: string }[] = [
  { name: 'Reference sheet: 10 t × 25 m', notes: 'Reproduces the company sample drawing: single girder, low-headroom hoist, FEM A5, 7.9 m lift. Weights, hook approaches and rail height are the sample values.', preset: 'reference-10t' },
  { name: 'Fabrication shop bay: 5 t × 15 m', notes: 'Light bay crane over the welding line. Pendant control. Weights and supply power still to be confirmed with the hoist maker.', preset: 'workshop-5t' },
  { name: 'Heavy bay: 20 t × 18 m', notes: 'Top of the single-girder range. The checks panel suggests considering a double girder. Check headroom against the roof truss before quoting.', preset: 'heavy-20t' },
];

// Admin task: prefer the direct (non-pooled) connection when one is configured.
const db = new PrismaClient({ datasourceUrl: withPoolDefaults(process.env.DIRECT_URL ?? process.env.DATABASE_URL ?? '') });
try {
  const cost = Number(process.env.BCRYPT_COST ?? 12);
  const user = await db.user.upsert({
    where: { email: DEMO_USER.email },
    update: { passwordHash: await bcrypt.hash(DEMO_USER.password, cost) },
    create: { email: DEMO_USER.email, displayName: 'Demo engineer', passwordHash: await bcrypt.hash(DEMO_USER.password, cost) },
  });
  await db.design.deleteMany({ where: { userId: user.id } });
  for (const s of SEEDS) {
    const preset = PRESETS.find((p) => p.id === s.preset);
    const a = analyze(preset?.inputs);
    if (!a.ok || !a.inputs || !a.model) throw new Error(`Seed design "${s.name}" is invalid: ${JSON.stringify(a.issues)}`);
    await db.design.create({
      data: {
        userId: user.id,
        name: s.name,
        notes: s.notes,
        craneType: a.inputs.craneType,
        capacityT: a.inputs.capacityT,
        spanM: a.inputs.spanM,
        currentVersion: 1,
        versions: {
          create: {
            n: 1,
            schemaVersion: SCHEMA_VERSION,
            engineVersion: ENGINE_VERSION,
            inputs: a.inputs as unknown as Prisma.InputJsonValue,
            checks: evaluateDesign(a.model) as unknown as Prisma.InputJsonValue,
            note: 'Seeded',
          },
        },
      },
    });
  }
  console.log(`Seeded demo user ${DEMO_USER.email} with ${SEEDS.length} designs.`);
} finally {
  await db.$disconnect();
}
