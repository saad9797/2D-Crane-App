# Crane GA: parametric overhead crane drawing generator

Pick a capacity, span, lift height and FEM group (or just describe the crane in a sentence); get a dimensioned general-arrangement (GA) sheet of a **top-running single-girder EOT crane**: front elevation in its building, plan, section A-A, a technical-data table, notes, title block and status stamp, on an A3 sheet. Save versioned designs, reopen, edit, restore, export PDF / SVG / DXF / PNG.

The point of the project is *honesty about the domain*: every derived dimension carries its formula, source and confidence, anything that is an estimate is marked `*` on the sheet itself, and a **Design Checks** panel states how each check was made. Read [RESEARCH_NOTES.md](RESEARCH_NOTES.md) (last section first) for what was researched and what is still a guess.

> **Preliminary sizing aid. Not a certified design. Final engineering by Modern Crane Co.**
>
> **Time spent:** _to be filled in by the author_ (the brief asks for the real hours here).

![Sample vs generated](docs/screenshots/sample-vs-generated.png)

*Left: the company sample. Right: the preset "Reference sheet (10 t / 25 m)", generated from inputs.*

**What matches the sample:** the same views and arrangement (front elevation in the building, plan below, section A-A at top right, technical data, status stamp, title block, 6 × 8 grid references); the headline data (10 t, 25 m, 7.9 m lift, FEM A5, M5 / M5 (FEM 2m), 6/1 m/min 2-speed hoist, 0-20 and 0-32 m/min stepless, 380V/48V/50Hz, 0.68 t, 8.9 t, 14.3 kW, E120 / RAL 1028); `Min.235`, `Min.920`, `Min.1150`, `7900`, `8321`, pendant `1000`, `25270` overall length; cutting-plane marks "A"; capacity "10t" on the girder; the wheel-load callout (72.3 kN* against 74.8 kN printed, −3 %, never tuned to it); end-stop and tolerance notes. **Deliberate differences:** English-only original title block and symbols instead of the sample's template and CAD artwork; schematic components; drawn to true scale per view (the sample says "not in scale"); estimates marked `*`; wheelbase 3600* and width 4110* (sample 3800 / 4310, both estimates 5 % low); Detail Z and the site mini-plan are not built; the section view is schematic.

| | |
|---|---|
| ![Editor](docs/screenshots/03-editor.png) | ![Checks](docs/screenshots/07-checks.png) |
| ![Dimensions](docs/screenshots/04-dimensions-hover.png) | ![Validation](docs/screenshots/05-validation.png) |

## Quick start (local)

Needs **Node 22** (`.nvmrc`; 20.12+ also works) and a PostgreSQL database.

```bash
npm run setup     # npm install, create .env files, start Postgres (Docker), migrate, seed the demo account
npm run dev       # web http://localhost:5173  ·  api http://localhost:4000
```

* **No Docker?** In a second terminal run `npm run db:embedded` (a real PostgreSQL from an npm package, same port and credentials as the compose file, UTF-8), then `npm run setup`.
* **Neon (or any Postgres)?** Put your connection strings in `apps/api/.env` (`DATABASE_URL`, `DIRECT_URL`) before `npm run setup`.
* **Demo login:** `demo@example.com` / `CraneDemo2026!`, or **Try the demo** (three sample cranes are seeded, the first is the reference sheet).

Verified from a clean copy of the repository (no `node_modules`, no `.env`): install, setup, lint, type-check, all tests, production build, dev servers and the end-to-end test.

### Scripts

| Command | What it does |
|---|---|
| `npm run setup` | install, create `.env` files, start the local DB, apply migrations, seed demo data |
| `npm run dev` | API (tsx watch) and web (Vite) together |
| `npm run build` / `npm start` | production build of API and web / run the built API |
| `npm test` | unit and integration tests of all workspaces (API tests start their own throwaway PostgreSQL) |
| `npm run test:e2e` | Playwright journey in a real browser (needs the DB running and migrated) |
| `npm run lint` · `npm run typecheck` | ESLint · strict `tsc` in every workspace |
| `npm run db:up` / `db:down` / `db:embedded` | Postgres via Docker Compose / stop it / Postgres without Docker |
| `npm run db:migrate` / `db:seed` | create a migration (dev) / reset and seed the demo user |

### Environment variables

`apps/api/.env.example` and `apps/web/.env.example` are pre-filled for the local database. The API validates its environment at boot and exits with a list of every problem.

| Variable | Where | Meaning |
|---|---|---|
| `DATABASE_URL` | api | Runtime connection. On Neon: the **pooled** string (host contains `-pooler`) |
| `DIRECT_URL` | api | Used by `prisma migrate` and the seed. On Neon: the **direct** (non-pooled) string |
| `JWT_SECRET` | api | 32+ characters. A development placeholder is refused when `NODE_ENV=production` |
| `JWT_EXPIRES_IN` | api | Token lifetime, default `12h` |
| `CORS_ORIGINS` | api | Comma-separated browser origins allowed to call the API |
| `TRUST_PROXY` | api | Reverse proxies in front of the API (Render: `1`) |
| `PORT`, `LOG_LEVEL`, `BCRYPT_COST`, `NODE_ENV` | api | Defaults `4000`, `info`, `12`, `development` |
| `VITE_API_URL` | web | API base URL, no trailing slash (default `http://localhost:4000`) |

## What it does

**Scope:** top-running **single-girder** EOT crane with underhung (optionally low-headroom) hoist and pendant control, 1 to 20 t, 5 to 31.5 m span. Double girders are not built; the Checks panel only suggests *considering* one above 15 t or 30 m (a warning, never an error; the sample does not trigger it).

**Inputs** (grouped): capacity (IS 3177 series), FEM crane group A1-A8, hoist and travel mechanism groups M1-M8; span, lift; hoisting (fast/slow), traversing and travelling speeds and drive types; trolley and crane weight, supply voltage / control voltage / frequency / supply power (all optional: empty prints **TBC**, never an invented number); rail, wall clearance, hook approach left/right, rail height above floor, pendant height; drawing number, customer, status (preliminary / for offer / issued), end-stop note, paint. Presets start from the reference sheet.

**Design checks** (deterministic, no model): allowable deflection (CMAA L/888, configurable, FEM/EN not verified), required stiffness `I ≥ 888·P·L²/(48·E)` (golden-tested), wheelbase ≥ span/8 (CMAA 74), estimated max static wheel load, "consider double girder" hint, duty and camber notes. Each shows PASS / WARNING / FAIL / INFO as text plus a badge (Standard, Rule of thumb, Estimate, Input), its basis, assumptions, source link and a "Why?". Anything not actually checked is INFO, never a green tick.

**Drawing:** A3, first-angle projection, true scale per view (printed under each view and in the title block), ISO-style frame with grid references, dimension lines with extension lines and arrowheads, `Min.` prefixes, labels stacked in lanes and moved away from collisions (tested), estimates dashed + italic + `*`, building walls with hatch, floor line, pendant, cutting-plane marks, technical-data table, general notes, title block (owner Modern Crane Co, document number, status, revision = design version, date, scales, projection symbol), vertical status stamp.

**Editor:** "Describe your crane" prefill (deterministic parser, fields marked *From your description* or *Assumed* with the reason, Zod still the only gate), live preview from the shared engine, undo/redo, versions list and restore, zoom/pan/fit, view and dimension toggles, **highlight estimates** toggle, hover linking between drawing, dimension list and input fields, technical-data preview, assumptions, unsaved-changes guard, session draft recovery, conflict dialog, save as copy, "waking up the server" state, light/dark, print stylesheet, keyboard operable with aria-live announcements.

## Architecture

```
packages/shared    Zod schemas + the parametric engine (pure TypeScript, no I/O)
  schema.ts constants.ts   inputs (schema v2), vocabularies, tagged engineering constants
  model.ts validate.ts     inputs -> derived dimensions with provenance; two-tier validation
  checks.ts parse.ts       design checks; Tier 0 description parser
  views.ts dimensions.ts   front / plan / section geometry; dimension lanes and label placement
  sheet.ts technical.ts    A3 sheet, scale choice, title block, grid, technical-data rows
  scene.ts svg.ts dxf.ts   drawing primitives and renderers
apps/api           Express 4, Prisma 6, PostgreSQL (Neon), JWT, pdfkit
apps/web           React 18, Vite, MUI 6 (custom theme), React Query
```

The same primitives are rendered to SVG (browser and file), PDF (vector, server) and DXF, so the screen, PDF and CAD file cannot disagree. Client and server import the same `analyze()`.

**Data model:** `User`, `Design` (name, notes, craneType, capacityT/spanM for sorting, `currentVersion`), `DesignVersion` (`n`, `schemaVersion`, `engineVersion`, `inputs` JSON, `checks` snapshot, note; unique per design and `n`). Saving sends `expectedVersion` and inserts version n+1 in a transaction (atomic compare-and-set; stale = `409` with the current version). Restoring copies an old version as the newest; history is never rewritten. Old-shaped inputs are upgraded on read (`migrateInputs`); an old double girder is shown with a clear error.

## API

Base path `/api/v1`. JSON; errors are RFC 7807 `application/problem+json` with `code` and per-field `errors: [{ path, severity, code, message, hint }]`.

| Method and path | Auth | Purpose |
|---|---|---|
| `GET /health` | no | liveness plus a database check (`503` if down) |
| `POST /auth/register` · `/auth/login` · `GET /auth/me` | no/no/yes | accounts (bcrypt, 12 h JWT, HS256 only) |
| `GET /designs?q&sort&order&page&pageSize` | yes | my designs: search, sort, pagination |
| `POST /designs` | yes | create (version 1, checks snapshot stored) |
| `GET` · `PUT` · `DELETE /designs/:id` | yes | read (+ live issues, stored checks) · save a new version with `expectedVersion` · delete |
| `GET /designs/:id/versions` · `/versions/:n` | yes | history · one version |
| `POST /designs/:id/versions/:n/restore` | yes | restore as the newest version (`expectedVersion`) |
| `POST /designs/:id/duplicate` | yes | copy |
| `GET /designs/:id/export/{svg,pdf,dxf}` | yes | export a saved design |
| `POST /render` | no | validate; derived dimensions, assumptions, checks, technical rows, drawing SVG; stores nothing |
| `POST /design/parse` | no | Tier 0 description parser (`{ text }`) |
| `POST /export/{svg,pdf,dxf}` | no | export unsaved inputs |

Status codes: `400` malformed or out-of-range values, unknown fields, bad JSON · `401` token problems or bad credentials · `403` someone else's design · `404` unknown design, version or route · `409` stale version or duplicate email · `413` body over 100 kB · `422` well-formed but breaks an engineering rule · `429` rate limit · `503` database unreachable.

Security and robustness: helmet, CORS allow-list, 100 kB body limit, rate limits (login 10 failures / 15 min; render, export and parse 60 / min; register 20 / h), unknown fields rejected, nothing clamped silently, text stripped of control characters and escaped on every output, bcrypt, equal-time login failure, owner checks on every design route, redacted request logs, no stack traces in responses, fail-fast env validation, graceful shutdown, DB retry with backoff for Neon cold starts.

## Standards and sources

Read in full or in the issuing body's own document: **IS 3177:1999** (capacity series, wheel diameters, information sheet), **CMAA** buyers' guide and FAQ (girder deflection 1/888; CMAA 74 §3.6.1 wheelbase ≥ span/8). Secondary sources (marked Low/Medium in the notes): FEM/ISO mechanism groups, DIN 536 rails (Wirth Rail), vendor catalogues, a blog rail-load table, Kino Cranes depth rules. **House defaults** (tagged in `CONFIG` and the formula table): steel E = 200 GPa, 15 t / 30 m double-girder hint, 10 % trolley mass, all calibration constants. **Not verified:** the FEM / EN 15011 deflection limit, FEM crane-group definitions, ISO 5457 / 5455 / 129 texts. See RESEARCH_NOTES.md §3 and the second pass.

## Tests

| Suite | Count | What it covers |
|---|---|---|
| `packages/shared` (Vitest) | 164 | every input boundary and type, cross-field rules, **reference-sheet acceptance test** (headline data, Min.235/920/1150, 7900, 8321, wheel load within 10 % of 74.8 kN, hint not firing), golden F4 (5 t / 20 m -> 2.0e-3 m⁴), parser incl. 300-case fuzz, a 400+ design grid, **drawing linter on 12 sheets** (inside the frame, views clear of title block / data table / notes / stamp, no overlapping text, printed values equal model values, two arrowheads per dimension), DXF parse-back, SVG escaping, snapshots |
| `apps/api` (Vitest + Supertest, real PostgreSQL) | 50 | every failure class, validation bypass, injection, other users' ids, tampered / expired / `alg:none` tokens, concurrent saves and restores (exactly one wins), version history and restore, stored checks (UTF-8), old-shape upgrade, parse endpoint, exports, env validation, Neon retry |
| `apps/web` (Testing Library) | 27 | validation display and ARIA, optional fields, chips, hover linking, save → reopen → edit → save, undo/redo, description prefill, checks, versions, conflict dialog, unsaved guard, draft recovery |
| `apps/web/e2e` (Playwright) | 2 | register → describe → adjust → undo/redo → save → reload → reopen → edit → save → checks → versions/restore → export PDF/SVG/DXF/PNG → delete; and cross-account denial |

## Deploying to Render + Neon

Nothing here is deployed for you; these are the exact steps. `render.yaml` is a Blueprint (API web service + static site).

1. **Neon:** create a project; copy the **pooled** string (`-pooler` in the host) as `DATABASE_URL` and the **direct** string (no `-pooler`) as `DIRECT_URL`; both end `?sslmode=require` (drop `channel_binding=require`).
2. Push the repo to GitHub. Render → **New → Blueprint** → pick it.
3. `crane-api` variables: `DATABASE_URL`, `DIRECT_URL`, `CORS_ORIGINS` (= the web URL, no trailing slash). `JWT_SECRET` is generated. `crane-web`: `VITE_API_URL` (= the API URL, no trailing slash, build-time).
4. Deploy. The API build installs, compiles, runs `prisma migrate deploy` (over `DIRECT_URL`) and seeds the demo account; it starts with the pooled URL. Health check `/api/v1/health`. Correct the two URLs and redeploy if Render's names differ.
5. Open the web URL → **Try the demo**.

Free plan notes: the API sleeps after ~15 min idle and takes up to a minute to wake (Neon free scales to zero after ~5 min); the UI shows "Waking up the server…" and the API retries database connections with backoff. **Optional keep-warm:** ping `https://<api>/api/v1/health` every 10 minutes from any scheduler (for example a free uptime monitor); it also keeps Neon awake. The seed resets the demo user's designs on every deploy. The `render.yaml` build command (`npm ci -w …`) is untested on Render itself.

## Folder map

```
apps/api/        src/ (app, auth, routes, pdf, db, env, errors)  prisma/ (schema, 2 migrations, seed)  tests/
apps/web/        src/ (pages, components, editor, api, auth, lib, test)  e2e/
packages/shared/ src/ (engine and its tests)
scripts/         setup.mjs  embedded-db.mjs
docs/screenshots/  docker-compose.yml  render.yaml  RESEARCH_NOTES.md  AI_LOG.md
```

## Known limitations

* **Almost every derived dimension is an estimate**, calibrated to one company drawing and a few manufacturer tables. The ten questions at the end of RESEARCH_NOTES.md are what would make it trustworthy.
* Not built: double girder, cab, under-running, Detail Z, site mini-plan, third-angle projection, A2 / automatic sheet size, hover-from-technical-data-row to the *drawing*, a hosted LLM (Tier 1), structural checks.
* DXF is the sheet as plotted (R12 lines and text, not associative CAD dimensions; not audited with ezdxf). PDFs use the built-in Helvetica (no embedded font). PNG is rendered in the browser.
* Intermediate drawing scales (1:75, 1:125, …) are not ISO-preferred.
* One 12-hour JWT, no refresh token; the demo account is shared. No pinch-to-zoom on touch screens.
