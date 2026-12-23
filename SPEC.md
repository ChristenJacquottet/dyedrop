# Dyedrop: Product and Build Spec (v1)

> **Film it once. Drop it in every color.**

|          |                                                                                      |
| -------- | ------------------------------------------------------------------------------------ |
| Document | v1 build spec, single source of truth                                                |
| Date     | 2026-11-10                                                                           |
| Status   | M0 accepted under local-validation policy; evidence in docs/M0-ACCEPTANCE.md         |
| Name     | "Dyedrop" is a working name. Domain and trademark are **not yet checked** (see §19). |

---

## 0. Instructions for the building agent

1. This document is the source of truth. Build in the milestone order in §17. Each milestone has acceptance criteria. Do not start the next milestone until the current one passes. Acceptance gates are ordered. Existing speculative prototypes may be preserved and checked, but do not prove M1–M5 acceptance. Future independent tasks may overlap only after their prerequisite acceptance gates pass and their shared contracts are stable. _(Amended for the viewer-first public release by the 2026-12-01 entry in docs/DECISIONS.md; M1 real-capture acceptance remains open.)_
2. Wherever this spec says **verify**, check the current official docs or release page before implementing. Pin exact versions in lockfiles. Record every non-trivial choice in `docs/DECISIONS.md` (one short entry per decision: context, choice, reason).
3. The license policy in §15.2 is a hard constraint. Never add a dependency without checking its license against it.
4. Numbers marked **(est.)** are engineering estimates, not measurements. Replace them with measured values in `docs/BENCHMARKS.md` as you go.
5. Ask the human only for: secrets and API keys, Stripe products and prices, domain and DNS, approval of legal text, and real product captures. Make every other reasonable decision yourself and log it.
6. Prefer boring, well-documented tools. Do not add abstractions, services or features that this spec does not ask for.
7. Every user-facing string follows the voice rules in §5.4.

---

## 1. Summary

Dyedrop turns a 45-second phone video of a physical product into an editable 3D Gaussian-splat "twin". The user recolors it part by part (upper, sole, laces...) while logos and labels stay protected, then exports ad-ready stills, looping social videos and a shareable interactive **Drop page**.

- **Promise to a brand:** shoot one sample, show every colorway, without a reshoot or a 3D artist.
- **Promise for virality:** every output carries a signature **dye sweep** effect (the new color rises up the product as if it were being dipped in dye) and a link back to Dyedrop.
- **Promise to the business:** brands can test which colorways people want **before** manufacturing them, using the Drop page poll. That is a decision worth paying for.

---

## 2. Product decisions (made, with rationale)

| Decision              | Choice                                                                                                                                                                                                                                                                                                                                                                                                        | Why                                                                                                            |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| First paying customer | Small DTC and e-commerce brands (Shopify-type sellers) that sell products in several colorways: footwear, bags, accessories, drinkware, homeware, phone cases. Self-serve.                                                                                                                                                                                                                                    | Virality needs bottom-up users who post their outputs. Agencies pay well but do not spread a tool organically. |
| Second customer       | Creative agencies and studios, on the Studio plan, recruited as design partners from the founder's agency network.                                                                                                                                                                                                                                                                                            | Early revenue, demanding feedback, portfolio-grade demos.                                                      |
| Where processing runs | **Local first, cloud ready.** The GPU worker is a Docker container that pulls jobs from Postgres. Development and verification run on a local RTX 4090 (24 GB) or any CUDA-capable NVIDIA GPU (Turing/Ampere/Ada/Hopper/Blackwell). Launch workers target RTX 4090 and RTX 5090 (32 GB); the same image runs on rented cloud GPUs later. An 8 GB GPU remains an optional future `draft` compatibility target. | Near-zero GPU cost while finding product-market fit; no lock-in.                                               |
| v1 deliverables       | Colorway stills, looping orbit videos, a public Drop page (interactive 3D viewer, swatches, colorway poll) and an embed.                                                                                                                                                                                                                                                                                      | The shareable link and the short video are the viral loop.                                                     |
| Deferred              | Relighting (v2).                                                                                                                                                                                                                                                                                                                                                                                              | Research risk that does not change the core loop.                                                              |
| Signature effect      | Dye sweep, in every video preset and on every swatch tap on Drop pages.                                                                                                                                                                                                                                                                                                                                       | One recognizable visual makes clips identifiable when reposted.                                                |
| Monetization          | Freemium SaaS: watermark and badge on Free, monthly plans with product credits (§16).                                                                                                                                                                                                                                                                                                                         | Free outputs advertise the product; paid plans remove the watermark and add volume.                            |

---

## 3. Users and success metrics

### 3.1 Personas

- **Maya**, founder of a six-person bag and sneaker brand on Shopify. Launches 3–6 colorways a season and pays a photographer per SKU per color. Job: "Show every color before I have made them all, and find out which ones people want."
- **Theo**, creative technologist at an ad agency. Job: "Turn a client's sample into a week of social content and an interactive pitch demo by tomorrow."
- **Viewer** (anonymous). Sees a Drop clip on TikTok, Instagram or X, opens the link, taps swatches, votes, shares, taps "Make your own".

### 3.2 Metrics (instrument all of them in PostHog from M4 onward)

| Kind              | Metric                                                                                                                       |
| ----------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| North star        | Drops published per week                                                                                                     |
| Activation funnel | signup → upload started → product ready → first colorway → first render downloaded → first Drop published                    |
| Viral             | K-factor per week = signups attributed to `ref=drop` or `ref=wm` ÷ creators active that week                                 |
| Revenue           | Free→paid conversion, MRR, gross margin per processed product (GPU cost from `jobs.gpu_seconds`)                             |
| Quality           | Processing success rate on guided captures (target ≥ 85%), median upload-to-ready time on `standard` (target ≤ 25 min, est.) |

---

## 4. Scope

### 4.1 In scope for v1

1. Accounts (email magic link and Google). Each user gets a personal workspace.
2. Capture guide (mobile-first web page) and a printable capture mat PDF.
3. Resumable video upload from mobile and desktop browsers.
4. Processing pipeline: frames → masks → camera poses → splat training → cleanup → auto parts → web export.
5. Studio editor: 3D viewer, parts list (auto-proposed and click-to-segment), part locking, colorways (create, edit, duplicate, reorder, delete), live recolor.
6. Shots: camera presets × aspect ratios × backgrounds, hero stills, render queue, downloads (single file and zip).
7. Drops: public page, embed, social previews, colorway poll, owner analytics.
8. Billing: Stripe subscriptions and credits, plan limits, watermark rules.
9. Admin: job inspector, retry, failure browser, cost view.
10. DyeBench evaluation harness (synthetic and real) that gates quality in CI.

### 4.2 Out of scope for v1 (see roadmap §18)

Relighting; mesh or GLB export; pattern or texture replacement; gloss and material editing; native mobile app; Shopify app; "notify me" waitlists; batch multi-SKU upload; public API; multi-object scenes; products worn on people; transparent, mirrored or chrome products.

---

## 5. User experience

### 5.1 Core flow

1. **Sign up** from the landing page or from a Drop page ("Make your own, free").
2. **Read the capture guide** (60-second read, with a 20-second example clip). Optionally print the capture mat.
3. **New product:** enter a name, choose a category (footwear, bag, apparel accessory, drinkware, homeware, electronics accessory, other). The category decides which parts are proposed automatically (Appendix D).
4. **Upload** the video. The upload resumes from confirmed parts after the browser wakes or connectivity returns; mobile operating systems may suspend background uploads.
5. **Processing page** shows each stage live, with an ETA. The user can leave; an email arrives when the product is ready or has failed.
6. **Studio:** parts are already proposed. Logos and text are locked automatically. The user fixes parts by tapping the model, then builds colorways by picking a color for each part.
7. **Shots:** pick colorways, a camera preset, an aspect ratio and a background. Render. Download.
8. **Publish drop:** choose a title, visibility, an optional shop link and whether the poll is on. Get a link and an embed code. Share.

### 5.2 Screens and routes

| Route                | Screen                | Notes                                                                                                                    |
| -------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `/`                  | Landing               | Hero is a live Drop embed of a demo product, auto-cycling colorways with the dye sweep. One CTA: "Make your first drop". |
| `/capture`           | Capture guide         | Copy in Appendix B. Link to `/capture/mat.pdf`.                                                                          |
| `/app`               | Products              | Grid of products with status. Empty state: "Film a product to get started" + guide link.                                 |
| `/app/new`           | New product           | Name, category, upload.                                                                                                  |
| `/app/p/[id]`        | Processing / overview | Stage list with progress, ETA, cancel. On failure: reason, fix tips, "Upload a new video".                               |
| `/app/p/[id]/studio` | Studio                | Main editor (wireframe below).                                                                                           |
| `/app/p/[id]/shots`  | Shots                 | Render builder and render history.                                                                                       |
| `/app/p/[id]/drop`   | Drop settings         | Publish, unpublish, analytics.                                                                                           |
| `/d/[slug]`          | Drop page (public)    | Wireframe below. Server-rendered for social previews.                                                                    |
| `/embed/[slug]`      | Embed                 | Viewer and swatches only.                                                                                                |
| `/app/billing`       | Billing               | Plan, credits, Stripe portal link.                                                                                       |
| `/app/settings`      | Settings              | Profile, workspace, members (Studio).                                                                                    |
| `/admin`             | Admin                 | Role-gated. Jobs, failures, costs.                                                                                       |

### 5.3 Wireframes

**Studio, desktop**

```
+----------------------------------------------------------------------------------+
| < Products    Trail Runner                              [Shots]  [Publish drop]  |
+----------------+-----------------------------------------------+-----------------+
| Parts          |                                               | Colorways       |
|  o Upper       |                                               |  [##] Original  |
|  o Sole        |            3D viewer (Spark + three.js)       |  [##] Ocean     |
|  o Laces       |         drag to orbit, tap a part to select   |  [##] Volt      |
|  L Logo        |                                               |  + New colorway |
|  L Side text   |                                               |                 |
|                |                                               |  Ocean          |
| + Add a part   |                                               |  Upper [#1C4E80]|
|   (tap model)  |                                               |  Sole  [#F2F2F0]|
|                |                                               |  Laces [#1C4E80]|
+----------------+-----------------------------------------------+-----------------+
| (Original) (Ocean) (Volt) (+)                                  [Play dye sweep]  |
+----------------------------------------------------------------------------------+
   o = editable part   L = locked part
```

**Studio, mobile:** viewer fills the screen; swatch rail fixed at the bottom; "Parts" and "Colorway" open as bottom sheets.

**Drop page, mobile (the viral surface)**

```
+-----------------------------+
| Brand name          Share   |
|                             |
|                             |
|        3D product           |
|  (auto-rotates; drag/pinch) |
|                             |
|                             |
|  (o) (o) (o) (o)            |  <- swatch chips; tap = dye sweep
|  Ocean - concept colorway   |
|  [ Vote for Ocean ]  62%    |
|  [ Shop this product ]      |
|  Watch the video            |
|                             |
|  Made with Dyedrop.         |
|  Make your own, free        |
+-----------------------------+
```

### 5.4 Voice and copy rules

- Plain verbs, sentence case, no filler. Name things by what the user sees ("parts", "colorways", "drop"), never by internals ("Gaussians", "SfM", "splat").
- A button says exactly what happens, and the result uses the same verb: "Publish drop" → toast "Drop published".
- Errors state what happened and how to fix it, without apologizing. Example: "We couldn't place 40% of your video frames. The camera probably moved too fast. Film again more slowly, with steady light."
- Progress names stages in user terms: "Picking sharp frames", "Finding the product", "Working out camera positions", "Building the 3D model", "Cleaning up", "Finding parts", "Preparing the viewer".
- Unreleased colorways on public pages are labeled "concept colorway" (see §19.2).

### 5.5 Visual design direction

**Concept: the photo studio cyclorama.** The interface is a seamless paper backdrop, like a product photographer's sweep. The one bold move: **the backdrop color quietly shifts to complement the active colorway.** Compute it from the colorway's largest part color in OKLab: keep hue, set L = 0.93 and chroma = 0.02 (light mode) or L = 0.24 and chroma = 0.02 (dark mode). Everything else stays quiet so the product carries the color.

| Token                    | Light     | Dark      | Use                                                                            |
| ------------------------ | --------- | --------- | ------------------------------------------------------------------------------ |
| `cyc` (default backdrop) | `#DCDDDF` | `#2A2B2E` | Page background; replaced by the computed backdrop in Studio and on Drop pages |
| `paper`                  | `#F7F7F6` | `#202124` | Panels, sheets                                                                 |
| `ink`                    | `#000000` | `#FFFFFF` | Primary text, primary buttons, focus ring (2 px)                               |
| `graphite`               | `#5C5F66` | `#A3A6AD` | Secondary text                                                                 |
| `rule`                   | `#C4C6CA` | `#3A3C40` | Dividers, inputs                                                               |
| `alert`                  | `#C8102E` | `#FF5A6E` | Errors only                                                                    |

- There is no brand accent color. Colorways supply the color.
- **Type:** one family, Archivo (variable, Google Fonts), with a fallback stack of `system-ui, sans-serif`. Product and drop names use the expanded width (`wdth` 125, weight 600, tracking −0.01em). UI and body use normal width, weights 400 and 500. Hex codes use tabular figures. Scale: 12 / 14 / 16 / 20 / 28 / 40 / 64 px.
- **Signature component: the swatch chip.** Modeled on a printed color chip: a color block on top, the colorway name and hex below, 4 px radius. Selected state: 2 px `ink` outline. Locked parts show a small lock glyph, never a color.
- **Motion:** only the dye sweep (on colorway change) and job progress animate. With `prefers-reduced-motion`, the sweep becomes a 200 ms crossfade.
- **Avoid:** gradient washes, grids of identical shadowed cards, all-caps eyebrow labels, decorative icons.
- Quality floor: responsive to 360 px wide, visible keyboard focus everywhere, WCAG AA contrast, all controls reachable by keyboard and screen reader (the 3D viewer gets text alternatives: part list and colorway list).

---

## 6. System architecture

```
 Browser: Next.js app (React, three.js + Spark viewer)
     |  HTTPS                                   ^  Supabase Realtime (job progress)
     v                                          |
 Next.js route handlers (Vercel) ----------> Supabase: Postgres + Auth + Realtime
     |  presigned upload/download URLs          ^
     v                                          |  SQL: job claim (SKIP LOCKED), heartbeats, progress
 Cloudflare R2  <------- read / write ------- GPU worker(s): Docker + NVIDIA Container Toolkit
   private bucket: uploads, intermediates        - "batch" process: process_capture, render, publish
   public bucket (CDN): published drop assets    - "interactive" process: segment_part, preview
 Stripe --webhooks--> Next.js        Resend (email)      PostHog + Sentry (web and worker)
```

### 6.1 Why these pieces

- **Supabase** gives Postgres, auth, row-level security and Realtime in one managed service, and has a local dev stack (Supabase CLI).
- **Cloudflare R2** for files because published Drop assets (splat files of 5–20 MB and MP4s) are served to anonymous viewers; a viral spike must not create a large egress bill. Use the S3 API so storage can be swapped. Local dev uses MinIO.
- **Postgres as the job queue** (no Redis) because the worker needs only claim, heartbeat and progress, and one less service matters for a solo founder.
- **Vercel** for the web app. Nothing in the web app may require a GPU.

### 6.2 Job lifecycle

1. The web app inserts a row in `jobs` with `status = 'queued'`, a `queue` (`batch` or `interactive`) and a `priority`.
2. A worker process claims one job:

   ```sql
   UPDATE jobs SET status = 'running', locked_by = $worker_id, locked_at = now(),
                   heartbeat_at = now(), attempts = attempts + 1
   WHERE id = (
     SELECT id FROM jobs
     WHERE status = 'queued' AND queue = ANY($queues)
       AND required_profile = ANY($profiles::quality_profile[])
       AND NOT EXISTS (SELECT 1 FROM usage_ledger l WHERE l.job_id = jobs.id AND l.reason = 'refund')
     ORDER BY priority DESC, created_at, id
     FOR UPDATE SKIP LOCKED
     LIMIT 1)
   RETURNING *;
   ```
The accepted profile set is explicit: supporting `high` does not imply accepting `standard` or `draft`. Configure every compatible profile in `WORKER_PROFILES`. All job types require `required_profile`: capture jobs match the requested profile; render, segmentation and publish jobs use the effective source-model profile. The job payload schema and enqueue transaction must agree with this column. OOM fallback records both requested and effective profiles; it does not silently mutate other queued jobs.

3. The worker updates `heartbeat_at` every 10 s and writes `stage` and `progress` (0–1) whenever either changes, at most twice per second. Clients receive changes through Supabase Realtime on the `jobs` table, filtered by `product_id` and protected by RLS.
4. A reaper (runs inside each worker every 60 s) requeues `running` jobs whose heartbeat is older than 2 minutes, if `attempts < 3`; otherwise marks them `failed` with `E_WORKER_LOST`.
5. **Idempotent stages:** every pipeline stage writes its outputs under `private/products/{product_id}/{stage}/` and finishes by writing `_done.json` (inputs hash, versions, timings). On retry, completed stages with matching input/version/profile fingerprints and intact artifacts are skipped; changed inputs invalidate downstream stages. This is distinct from mid-stage checkpoint resume. Only stages explicitly declaring `resumable` retain matching incomplete work. Training opts in and restores optimizer, RNG, schedule and model state; other incomplete stages, including SfM, restart with clean directories. The M1 kill/restart test must prove that behavior.
6. On success or failure, the worker writes `gpu_seconds` and updates the product status, then reports the result through an authenticated internal web endpoint. The server validates the job identity, worker claim and terminal state, calls the privileged credit/refund functions (refund on every terminal processing failure, §10.4; transient retries do not refund), and triggers the "ready" or "failed" email. The worker never writes the ledger or executes billing functions directly. The result endpoint arrives with the actual worker/web vertical slice; M0 runs health/readiness only.

### 6.3 GPU process layout

| Machine           | Processes                             | Notes                                                                                                                                                                            |
| ----------------- | ------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RTX 3060 Ti, 8 GB | 1 process, queues `interactive,batch` | Optional future `draft` compatibility target; unverified on 8 GB. Interactive jobs wait for the current batch stage to finish.                                                   |
| RTX 4090, 24 GB   | 1 batch + 1 interactive               | Current development/M0 host and future GPU CI target. `standard` profile; explicitly accept `draft` where needed. Verify both processes fit together; otherwise use one process. |
| RTX 5090, 32 GB   | 1 batch + 1 interactive               | `high` profile; also takes `standard` jobs.                                                                                                                                      |

Configuration by env: `WORKER_QUEUES`, `WORKER_PROFILES` (which quality profiles this machine accepts), `WORKER_ID`. The interactive process keeps SAM and the current product's splat warm in memory (LRU of 3 products).

---

## 7. Repository layout

Monorepo with pnpm workspaces (TypeScript) and a uv-managed Python project.

```
dyedrop/
  apps/
    web/                    Next.js (App Router), TypeScript, Tailwind CSS
      app/                  routes from §5.2
      components/viewer/    Spark viewer, recolor worker, dye sweep
      lib/                  supabase clients, r2, stripe, plans.ts, analytics
  packages/
    colorway/               TypeScript color engine (§11). Pure functions, no DOM.
    schemas/                JSON Schemas (job payloads, colorway spec, render spec)
                            -> generated TS types and Pydantic models
  services/
    worker/                 Python 3.12 package `dyedrop_worker`
      dyedrop_worker/
        main.py             queue loop, heartbeats, reaper
        pipeline/           ingest, frames, masks, sfm, normalize, train, cleanup, parts, export
        color/              Python color engine (mirror of packages/colorway)
        render/             camera paths, compositing, encode, watermark
        models/             SAM wrapper, part lifting
        storage.py, db.py, profiles.py, errors.py
      tests/
      Dockerfile            CUDA base image, ffmpeg, COLMAP, Python deps
  bench/
    dyebench/               evaluation harness (§14)
    fixtures/               manifest of fixture captures (files live in R2, not git)
    synth/                  Blender scripts that generate synthetic ground-truth captures
  infra/
    docker-compose.yml      supabase (via CLI), minio, web, worker
    supabase/migrations/    SQL from §8
  docs/
    DECISIONS.md  BENCHMARKS.md  capture-guide.md  RUNBOOK.md
  tools/
    mat/                    script that generates the printable capture mat PDF
```

Shared contracts: `packages/schemas` is the only place job payloads and colorway specs are defined. Generate both TS types and Pydantic models from it in CI and fail the build if the generated files are stale.

---

## 8. Data model

All tables live in `public`, have `created_at timestamptz default now()` and RLS enabled. SQL below is the domain outline; the executable, constrained schema and policies are in `infra/supabase/migrations`. Members may read their workspace data. Workspace membership, plans, admin flags, jobs, credits and analytics writes are server-owned; membership is not permission to edit billing or grant oneself access. Child tables inherit workspace ownership through `products`. The worker uses a dedicated database role with explicit table grants, never the unrestricted Supabase service key. The API uses server-only privileged operations for billing and queue transitions. Anonymous users do not query poll identities or raw analytics.

```sql
create type plan_tier as enum ('free', 'creator', 'studio');
create type product_status as enum ('draft', 'uploading', 'queued', 'processing', 'ready', 'failed');
create type quality_profile as enum ('draft', 'standard', 'high');
create type job_type as enum ('process_capture', 'segment_part', 'render', 'publish');
create type job_status as enum ('queued', 'running', 'succeeded', 'failed', 'canceled');
create type drop_visibility as enum ('public', 'unlisted', 'private');

create table workspaces (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan plan_tier not null default 'free',
  stripe_customer_id text unique
);

create table memberships (
  workspace_id uuid references workspaces on delete cascade,
  user_id uuid references auth.users on delete cascade,
  role text not null check (role in ('owner', 'member')),
  primary key (workspace_id, user_id)
);

create table profiles (
  user_id uuid primary key references auth.users on delete cascade,
  display_name text,
  is_admin boolean not null default false,
  ref_source text            -- e.g. 'drop:<slug>' or 'wm' (watermark), for K-factor
);

create table products (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  name text not null,
  category text not null,
  status product_status not null default 'draft',
  profile quality_profile not null default 'standard',
  source_video_key text,
  scene_meta jsonb not null default '{}',   -- normalization transform (§10.2.5), bounds,
                                            -- splat counts, quality metrics, capture report
  error_code text,
  error_detail text,
  deleted_at timestamptz
);

create table assets (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  kind text not null,        -- source_video | splat_ply | splat_web | splat_web_lite | part_labels
                             -- | thumbnail | render_video | render_still | render_zip
  bucket text not null check (bucket in ('private', 'public')),
  key text not null,
  bytes bigint,
  meta jsonb not null default '{}'
);

create table parts (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  label_index smallint not null,          -- index into the part_labels asset
  name text not null,
  locked boolean not null default false,
  source text not null check (source in ('auto', 'user')),
  ref_oklab float8[] not null,            -- reference color (§11.3), length 3
  gaussian_count int not null,
  sort_order int not null default 0,
  unique (product_id, label_index)
);

create table colorways (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  name text not null,
  is_original boolean not null default false,  -- exactly one per product; not editable
  is_concept boolean not null default true,     -- shown as "concept colorway" on Drops
  spec jsonb not null,                          -- validated by schemas/colorway.json (§11.2)
  swatch_hex text not null,                     -- color shown on the chip
  sort_order int not null default 0
);

create table renders (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references products on delete cascade,
  spec jsonb not null,               -- validated by schemas/render.json (§12)
  job_id uuid,
  asset_id uuid references assets,
  watermarked boolean not null
);

create table drops (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null unique references products on delete cascade,
  slug text not null unique,          -- 8-char base58, plus optional vanity on Studio
  title text not null,
  brand_name text,
  visibility drop_visibility not null default 'public',
  shop_url text,
  poll_enabled boolean not null default false,
  colorway_ids uuid[] not null,       -- published subset and order
  published_at timestamptz,
  show_badge boolean not null default true
);
-- RLS: anonymous listing only when visibility = 'public' and published_at is not null.
-- Unlisted Drops require server-side exact-slug lookup; they cannot be enumerated through the anonymous table API.

create table drop_events (
  id bigserial primary key,
  drop_id uuid not null references drops on delete cascade,
  type text not null check (type in ('view','swatch_tap','sweep_complete','share','cta_shop','cta_make_own','embed_view','video_play')),
  colorway_id uuid,
  visitor_hash text not null,         -- daily HMAC analytics identity; never raw IP
  ref text
);
-- RLS: insert only through the API route (service role). Owners read aggregates through a view.

create table poll_votes (
  drop_id uuid not null references drops on delete cascade,
  colorway_id uuid not null references colorways on delete cascade,
  voter_hash text not null,           -- stable per-drop HMAC of random browser voter token
  primary key (drop_id, voter_hash)  -- one vote per visitor per drop; a new vote replaces the old
);

create table jobs (
  id uuid primary key default gen_random_uuid(),
  product_id uuid references products on delete cascade,
  type job_type not null,
  queue text not null check (queue in ('batch', 'interactive')),
  priority int not null default 0,    -- studio plan +10; interactive +100
  required_profile quality_profile not null, -- exact compatibility filter for every job type
  payload jsonb not null,             -- validated by schemas/jobs/*.json
  status job_status not null default 'queued',
  stage text,
  progress real not null default 0,
  eta_seconds int,
  attempts int not null default 0,
  locked_by text,
  locked_at timestamptz,
  heartbeat_at timestamptz,
  error_code text,
  error_detail text,
  gpu_seconds real not null default 0,
  updated_at timestamptz not null default now()
);
create index on jobs (status, queue, priority desc, created_at);

create table credit_lots (
  id uuid primary key default gen_random_uuid(),
  workspace_id uuid not null references workspaces on delete cascade,
  kind text not null check (kind in ('monthly','purchase','refund','admin')),
  quantity int not null check (quantity > 0),
  remaining int not null check (remaining >= 0 and remaining <= quantity),
  expires_at timestamptz,             -- monthly: period end; purchase/refund: null
  grant_key text not null unique,     -- invoice/period/purchase event business identity
  source_lot_id uuid references credit_lots,
  check (kind <> 'monthly' or expires_at is not null)
);

create table usage_ledger (
  id bigserial primary key,
  workspace_id uuid not null references workspaces on delete cascade,
  lot_id uuid not null references credit_lots,
  delta int not null check (delta <> 0),
  reason text not null check (reason in ('grant','process_capture','refund')),
  job_id uuid references jobs,
  idempotency_key text not null unique
);

create table subscriptions (
  workspace_id uuid primary key references workspaces on delete cascade,
  stripe_subscription_id text unique not null,
  plan plan_tier not null,
  status text not null,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null
);
```

Credit availability is the sum of remaining credits in unexpired lots, computed at transaction time; there is no authoritative single balance. Credit writes lock the workspace row, then choose monthly lots by earliest expiry, followed by non-expiring lots. Upload completion inserts the job and debits one credit in the same transaction; concurrent uploads cannot overdraw. A transient retry uses the same job and debit. A refunded terminal job cannot be debited or claimed again; an explicit new attempt creates and debits a new capture job. One debit and at most one refund per job are enforced by unique business keys. Refunds restore the source lot while unexpired; if it expired, create a non-expiring replacement refund lot referencing it. Grant keys cannot use the reserved `refund:` namespace. That exception preserves the promised refund even across period end. Cancellation before a GPU stage finishes uses the same refund operation; later cancellation does not refund. Stripe event deduplication and lot grant keys both apply (distinct Stripe events may refer to the same invoice). Only privileged transactional functions mutate credit lots or the ledger; the service role cannot insert, update, delete or truncate them directly. Webhooks and plan enforcement arrive in M7.

### 8.1 Storage layout (R2)

```
private/products/{product_id}/source/video.{ext}
private/products/{product_id}/{stage}/...            pipeline intermediates, _done.json per stage
private/products/{product_id}/model/splat.ply        full-quality cleaned splat
private/products/{product_id}/model/part_labels.bin  per-Gaussian labels + memberships (§10.2.8)
private/products/{product_id}/renders/{render_id}.{mp4|png|jpg|zip}
public/drops/{slug}/{colorway_id}.spz                baked per colorway (desktop)
public/drops/{slug}/{colorway_id}.lite.spz           baked per colorway (mobile)
public/drops/{slug}/base.spz + parts.bin             for live dye sweep on the page
public/drops/{slug}/og.jpg, preview.mp4
```

Raw uploads and intermediates are deleted 30 days after the product reaches `ready` (keep `model/` and renders). Strip EXIF and GPS metadata from anything copied to the public bucket.

---

## 9. API (Next.js route handlers)

All `/api/app/*` routes require a session and check workspace membership. Validate every body against JSON Schema 2020-12 in `packages/schemas/dyedrop.schema.json` (Ajv for TypeScript, generated Pydantic models for Python). Generated TS types alone do not validate runtime input. Enqueue validates the discriminated payload, job type, queue and required profile together. Errors return `{ error: { code, message } }` with a user-safe message.

| Method and path                                           | Purpose                                                                                                                                                                                                                      |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `POST /api/app/products`                                  | Create a product `{name, category}`. Returns `{product_id, upload}` where `upload` holds S3 multipart upload ids and presigned part URLs (part size 16 MB, URLs valid 1 h). Rejects if the plan has no product credits left. |
| `POST /api/app/products/:id/upload/parts`                 | Presign more part URLs (resume after expiry).                                                                                                                                                                                |
| `POST /api/app/products/:id/upload/complete`              | Complete multipart upload, debit 1 credit, enqueue `process_capture`.                                                                                                                                                        |
| `POST /api/app/products/:id/cancel`                       | Cancel processing (refund if no GPU stage finished).                                                                                                                                                                         |
| `GET /api/app/products/:id`                               | Product, parts, colorways, latest job, signed viewer URLs.                                                                                                                                                                   |
| `POST /api/app/products/:id/segment`                      | Interactive part edit: `{view: {camera}, points: [{x,y,positive}], mode, part_id?}` where `mode` is `new`, `add` or `subtract`. Enqueues `segment_part` on `interactive`. Target ≤ 5 s round trip on a warm worker (est.).   |
| `PATCH /api/app/parts/:id`                                | Rename, lock or unlock, reorder.                                                                                                                                                                                             |
| `DELETE /api/app/parts/:id`                               | Merge the part's Gaussians back into "Body" (label 0).                                                                                                                                                                       |
| `GET/POST/PATCH/DELETE /api/app/products/:id/colorways`   | Colorway CRUD. The Original colorway cannot be edited or deleted.                                                                                                                                                            |
| `POST /api/app/products/:id/renders`                      | Create a render from a render spec (§12). Checks plan limits. Enqueues `render`.                                                                                                                                             |
| `GET /api/app/renders/:id/download`                       | Signed download URL (10 min).                                                                                                                                                                                                |
| `POST /api/app/products/:id/drop`                         | Create or update the drop and enqueue `publish` (bakes files to the public bucket).                                                                                                                                          |
| `DELETE /api/app/products/:id/drop`                       | Unpublish (delete public files, keep the row).                                                                                                                                                                               |
| `GET /api/app/drops/:id/stats`                            | Aggregates: views, unique visitors, swatch taps per colorway, votes per colorway, CTA clicks, by day.                                                                                                                        |
| `POST /api/drops/:slug/events`                            | Public. Batched events (max 20 per request). Rate limit 60 requests/min per visitor hash.                                                                                                                                    |
| `POST /api/drops/:slug/vote`                              | Public. `{colorway_id}`. Upserts the stable browser voter's vote (§13.2). Validate the Drop is published, poll enabled, and colorway in its published subset. Rate limited.                                                  |
| `POST /api/billing/checkout` / `POST /api/billing/portal` | Stripe Checkout session and Customer Portal session.                                                                                                                                                                         |
| `POST /api/webhooks/stripe`                               | Verify signature; handle `checkout.session.completed`, `customer.subscription.updated/deleted`, `invoice.paid` (monthly credit grant). Idempotent by event id.                                                               |
| `POST /api/internal/notify`                               | Worker → web, shared-secret auth. Sends "ready" or "failed" emails.                                                                                                                                                          |

Public pages `/d/[slug]` and `/embed/[slug]` are server components with `generateMetadata` producing Open Graph and Twitter tags: `og:image` (1200×630 grid still), `og:video` (the preview MP4), canonical URL, and `?ref=drop` on every outbound "Make your own" link.

---

## 10. Worker pipeline (`process_capture`)

### 10.1 Quality profiles

All plans process on `standard` by default (free outputs are ads for the product, so they must look good). Studio can choose `high`. `draft` is the lower-cost local benchmark profile on the current RTX 4090; 8 GB compatibility remains unverified. All numbers are **(est.)**; measure them on fixtures in M1 and update this table.

| Profile    | Target GPU | Frames used | Training long side | Iterations | Max Gaussians | Web export (desktop / lite) |
| ---------- | ---------- | ----------- | ------------------ | ---------- | ------------- | --------------------------- |
| `draft`    | 8 GB       | 120         | 1000 px            | 7,000      | 300k          | 300k / 120k                 |
| `standard` | 24 GB      | 200         | 1600 px            | 30,000     | 1.0M          | 500k / 200k                 |
| `high`     | 32 GB      | 260         | 2000 px            | 30,000     | 2.0M          | 500k / 200k                 |

On a CUDA out-of-memory error in any stage, retry that stage once with the next lower profile and log `profile_downgraded` in `scene_meta`.

### 10.2 Stages

Each stage reports `stage` and `progress` and writes `_done.json`. Stage weights for the overall progress bar: ingest 2%, frames 5%, masks 10%, sfm 15%, normalize 2%, train 50%, cleanup 6%, parts 7%, export 3%.

**10.2.1 Ingest ("Checking your video")**

- `ffprobe` the upload. Accept H.264, HEVC and ProRes in MP4 or MOV. Duration 15–180 s. Short side ≥ 720 px (warn below 1080). Frame rate ≥ 24.
- Apply rotation metadata. Convert HDR (HLG or PQ, common on iPhones) to SDR BT.709 with ffmpeg `zscale` + `tonemap` before anything else. Handle variable frame rate.
- Errors: `E_VIDEO_INVALID`, `E_VIDEO_TOO_SHORT`, `E_VIDEO_TOO_LONG`, `E_VIDEO_LOW_RES`.

**10.2.2 Frames ("Picking sharp frames")**

- Decode a 640 px proxy. For every frame compute sharpness (variance of the Laplacian).
- Split the timeline into N equal windows (N = profile frame count) and keep the sharpest frame in each window. Drop windows whose best sharpness is below 0.35 × the median.
- If fewer than 60% of windows survive: `E_TOO_BLURRY`.
- Extract the chosen frames at full resolution, resize to the profile long side, save as JPEG quality 95.
- Write a capture report into `scene_meta.capture`: blur ratio, duration, frames kept.

**10.2.3 Masks ("Finding the product")**

- Use a SAM video model to produce one product mask per frame. Default: SAM 2 (Apache-2.0) with a point prompt at the center of the sharpest frame. Optional: SAM 3 with a text prompt equal to the category noun (Appendix D), only after the operator obtains gated weights, accepts the custom license and explicitly selects it. No weights or gated tokens in Git, default images, or CI. Propagate forward and backward through the frames.
- Post-process: keep the largest connected component, fill holes, dilate 3 px.
- M1 uses SAM 2.1 Large with the reviewed Apache-2.0 checkpoint, full-SHA-256 verified before inference. Disambiguate center-point/guide-box candidates by confidence; reject frame-edge patches and candidates covering detected mat markers. If the sharpest frame has no plausible center-point mask during bootstrap, record an unseeded diagnostic mask set so camera recovery can proceed before deciding product failure. After camera recovery, verify that the bootstrap product points stand in 3D above the supporting ground plane (`has_product_relief`). When bootstrap points have valid 3D relief, above-ground observations connected to bootstrap product points prompt independent SAM parts every five selected frames, within the pinned model's seven-frame memory (connection edges <= 0.15 bootstrap radii, within 1.5 radii). When bootstrap masks are empty or segment a flat surface patch (such as a floor tile or mat patch beside an off-center sneaker), locate a single framed 3D above-plane component in the sparse model and re-seed SAM 2 directly from its 2D projections while excluding verified ground-plane observations; fail fast with `E_MASK_FAILED` if no single clear 3D product stands above the plane. Touching clutter still requires inspection of stored prompts and masks on a real capture. Never use synthetic ground-truth masks, materials or camera poses as inference prompts.
- Sanity check: final mask area between 3% and 80% of the frame in at least 80% of frames, else `E_MASK_FAILED`. Bootstrap masks may be incomplete while camera geometry is recovered; they are explicitly diagnostic. Apply the unchanged area gate after refinement and again after undistortion, before any training.
- License note: check §15.2 before explicitly enabling SAM 3; record the chosen model and its license in `DECISIONS.md`.

**10.2.4 Camera poses ("Working out camera positions")**

- M1 uses the pinned COLMAP 4.2.1 external CLI (commit `bd1fcf654d2dd8fefa1466999c190a246f83f4b9`) and its documented text interchange format. Its native dependency graph includes copyleft libraries, so do not import/link pycolmap under §15.2. Verify actual CLI commands in the optional reconstruction image. Extract features on full frames: the textured table or capture mat helps matching.
- One shared camera, `SIMPLE_RADIAL`. Exhaustive matching when frames ≤ 150. Otherwise use sequential matching (overlap 15) plus explicit matching between the first and last 15 frames to close an orbit; no vocabulary-tree model download. Standard/high remain unaccepted until independently measured.
- Mapper: invoke `colmap global_mapper`; GLOMAP is integrated in COLMAP 4.x. Fall back to `colmap mapper` if global mapping registers fewer than 80% of frames. Convert each candidate model to TXT, then apply the same component and reprojection gates to the selected reconstruction.
- COLMAP 4.2+ can return several disconnected components. Use the largest. If two or more components each hold ≥ 25%: `E_SFM_DISCONNECTED`; otherwise if the largest holds < 80%: `E_SFM_LOW_REGISTRATION`.
- Gates: registered frames ≥ 80% (`W_SFM_LOW_REGISTRATION` below 90%), mean reprojection error ≤ 1.5 px. Product initialization additionally rejects observations with reprojection error > 1.5 px, fewer than three tracked views or triangulation parallax < 2°.
- Undistort to `PINHOLE` for training.
- If capture-mat markers are detected (OpenCV ArUco/ChArUco), use them for metric scale and the ground plane.

**10.2.5 Normalize (part of "Working out camera positions")**

- Ground plane: RANSAC plane fit on sparse points that project outside the product mask in most views (the table), or the mat plane when markers were found. "Up" is the plane normal, oriented toward the cameras.
- Product points: sparse points inside the mask in ≥ 70% of the views where they are visible.
- Exclude below-plane and isolated far sparse product points before estimating extent. Reject an extent larger than the recovered camera orbit. New frame: origin at the midpoint of the filtered footprint's projected bounds on the plane, y-axis up, scale so its bounding sphere has radius 1. A dense logo patch must not pull the origin toward its feature median. Store the 4×4 transform in `scene_meta.transform`, and metric radius separately when the mat establishes scale.
- Coverage: compute camera azimuth and elevation relative to the product. If azimuth coverage < 300°, warn `W_COVERAGE_BACK` and suggest filming a full circle. If max elevation < 30°, warn `W_COVERAGE_TOP` and suggest a second, higher circle. Store the covered ranges; camera presets clamp to them (§12.2).
- If the table establishes a ground plane and the printed mat does not establish scale, continue with `normalized_radius_metres: null` and warn `W_MAT_SCALE_UNAVAILABLE`. The CLI saves warning messages and capture-guide section IDs alongside their codes.

**10.2.6 Train ("Building the 3D model")**

- gsplat v1.5.3 (Apache-2.0; reviewed release candidate, add and lock in M1), MCMC densification strategy, Gaussian cap from the profile, SH degree 3 enabled progressively (one degree every 1,000 iterations), antialiased rasterization mode.
- Initialize from the sparse points inside the product region.
- **Object-only training:** each iteration, pick a random solid background color, composite the render over it, and replace the ground-truth background pixels (outside the mask) with the same color. This forces a clean, transparent background.
- Loss: 0.8 × L1 + 0.2 × (1 − SSIM), plus opacity and scale regularizers of 0.01 each, following the tagged v1.5.3 MCMC example preset (the generic trainer defaults are zero). Calibrate these values in M1.
- **Exposure compensation:** learn a per-frame 3×3 color matrix + bias (identity init, L2-regularized toward identity) applied to the render during training only. Constrain the mean training-view correction to identity to remove the global color gauge. Discard it at inference. This absorbs phone auto-exposure drift.
- Hold out every 10th registered frame from optimization; exclude training views with near-identical recovered poses (translation < 0.001 of the median camera radius and rotation < 0.1°). Camera recovery and sparse initialization use the selected frames; this is an optimization holdout, not a claim of unseen-input camera recovery. Log masked PSNR and black-composited foreground SSIM/LPIPS into `scene_meta.metrics`, with split counts in `scene_meta.stages.train`. Synthetic evaluation uses independently rendered object-index masks only after training; record hashes and foreground precision/recall to expose background contamination.
- Checkpoint every 5,000 iterations so a retried job resumes.
- `E_TRAIN_DIVERGED` if mean held-out runtime `quality_psnr` is below 20 dB. Score the SAM-mask interior after four-connected erosion of max(8, ceil(8 × long-side pixels / 1000)) pixels, excluding training dilation and boundary uncertainty. Use all interior pixels independently of predicted opacity, so low opacity cannot remove pixels from the evaluated region. If the interior has fewer than max(64, 5% of mask pixels), raise `E_MASK_FAILED`. Keep whole-mask `masked_psnr` as a diagnostic. M1 calibration uses two matte models, a glossy warning model and missing/inverted-product controls; real-capture calibration remains open. Independent synthetic foreground PSNR >= 28 dB remains unchanged.

**10.2.7 Cleanup ("Cleaning up")**

- Remove background floaters: using weight accumulation (§10.2.8) over all training views with the product masks, delete Gaussians whose outside-mask weight exceeds their inside-mask weight.
- Remove Gaussians below the ground plane (y < −0.01), with opacity < 0.005, or with largest scale > 0.25 (normalized units).
- Fine-tune for 1,000 iterations after pruning (est.).
- Reapply the same mask, below-ground, opacity and scale cuts after the 1,000-step fine-tune so optimization cannot reintroduce rejected Gaussians. Preserve the complete optimization checkpoint as `cleanup/trained.pt`; persist pruned model-only weights as `cleanup/final.pt` and export that same state to `model/splat.ply`. Verify finite fields, counts/bounds and an exact PLY parameter/render round-trip.
- Shininess check: opacity-weighted ratio of higher-order SH energy to DC energy. Initial M1 warning threshold is 0.05, calibrated against two matte fixtures and one glossy stress fixture; record the limited evidence in `BENCHMARKS.md`. Above it add `W_SHINY`: "Shiny surfaces may look patchy in some angles." This heuristic is not a general surface classifier and does not itself fail processing. Preserve its diagnostic before applying the independent 20 dB quality failure.
- Save `model/splat.ply`.

**10.2.8 Parts ("Finding parts")**

_Views._ Render 16 views (8 azimuths × 2 elevations inside the covered range) at 1024 px with alpha.

_2D proposals._ With SAM 3.x, run the category's noun-phrase prompts (Appendix D) on every view. With SAM 2, run automatic mask generation and keep masks that overlap the product. SAM 2 does not provide noun-phrase semantics: use generic part names and require review of labels and protected regions before recoloring; do not claim automatic semantic logo protection from this fallback. M2 must verify the selected mode against its full gates.

_Lifting 2D masks to 3D (weight accumulation)._ For a Gaussian i and pixel p, its blending weight is w(i,p) = T(i,p) · α(i,p). For a candidate part c:

```
inside_c(i) = sum over views v, pixels p in mask_c,v of w(i,p)
total(i)    = sum over views v, all pixels p        of w(i,p)
m_c(i)      = inside_c(i) / (total(i) + 1e-8)
```

Implementation: render an extra per-Gaussian scalar feature f = 1 (a tensor with `requires_grad=True`) through gsplat's `rasterization` as a color channel (v1.5.3 supports N-D features with `sh_degree=None`, `colors` shaped `[N,D]` or batched equivalents). Let loss = Σ_p mask(p) · render_f(p). After `backward()`, `f.grad[i]` equals Σ_{p in mask} w(i,p). Use a fresh scalar feature leaf for each pass, freeze/detach geometry and opacity, and test accumulated gradients against a tiny explicit alpha-compositing oracle in M2. This mathematical inference from linear alpha blending has not been GPU-verified in M0. One forward and backward pass per view per mask. (This is the idea behind FlashSplat, ECCV 2024.)

_Assignment._ `label(i) = argmax_c m_c(i)` if that maximum ≥ 0.5, else label 0 ("Body"). Store `membership(i)` = that maximum as uint8 (0–255). Smooth once: median of labels over each Gaussian's 8 nearest neighbors (by center), mean of memberships.

_Cleanup._ Merge candidates whose Gaussian sets have IoU > 0.6. Drop parts with < 0.5% of Gaussians, except lock-set parts (logo, text, label, print), which survive with ≥ 200 Gaussians. Auto-lock every part from the lock set. Name parts from their prompt in title case ("Sole").

_Output._ `model/part_labels.bin`: little-endian header `{magic "DDPL", u16 version = 1, u32 count, u16 num_parts}`, then `u8 label[count]`, then `u8 membership[count]`, in the same Gaussian order as `splat.ply`. Insert one `parts` row per label with its reference color (§11.3).

**10.2.9 Export ("Preparing the viewer")**

- Decimate to the desktop and lite counts by importance = opacity × projected area summed over the 16 views; keep the top N. Carry labels and memberships through by index, and write a labels file per exported splat (each export has its own Gaussian order).
- Write SPZ files that Spark can read (**verify** tooling: Niantic's `spz` library or PlayCanvas `splat-transform`; Spark reads PLY, SPZ, SPLAT, KSPLAT and SOG). Record the choice in `DECISIONS.md`.
- Thumbnail: front three-quarter view, 512 px PNG.
- Viewer manifest JSON: bounds, transform, covered camera ranges, parts (label, name, locked, ref_oklab), file URLs.
- Set product status `ready`; send the "ready" email.

### 10.3 Interactive part editing (`segment_part`, queue `interactive`)

1. Render the user's current view (camera from the viewer, in normalized coordinates) at 1024 px from the cached splat.
2. Run SAM with the user's positive and negative points → a 2D mask.
3. Lift it to 3D for that view only → seed Gaussians.
4. **Propagate to hidden sides:** render the 8 surrounding standard views; in each, render the seed membership as a feature to get a 2D seed mask, and use its bounding box and centroid as the SAM prompt for that view. Lift all resulting masks together → final membership.
5. Apply mode: `new` (create a part), `add` (union into `part_id`), `subtract` (move matching Gaussians back to Body).
6. Write updated labels (desktop, lite and full), recompute the part's reference color, and return the viewer manifest delta. Target ≤ 5 s on a warm 4090 (est.).

### 10.4 Error and warning codes

| Code                                                                                                | User message (short form)                                                                                                                   | Credit refunded? |
| --------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------- |
| `E_VIDEO_INVALID`                                                                                   | "This file isn't a video we can read. Upload an MP4 or MOV from your phone camera."                                                         | Yes              |
| `E_VIDEO_TOO_SHORT` / `E_VIDEO_TOO_LONG`                                                            | "Videos need to be between 15 seconds and 3 minutes."                                                                                       | Yes              |
| `E_VIDEO_LOW_RES`                                                                                   | "This video is too small. Film at 1080p or 4K."                                                                                             | Yes              |
| `E_TOO_BLURRY`                                                                                      | "Most frames are blurry. Move slower and keep the product in focus."                                                                        | Yes              |
| `E_MASK_FAILED`                                                                                     | "We couldn't find one clear product. Film a single product filling about half the frame."                                                   | Yes              |
| `E_SFM_LOW_REGISTRATION`                                                                            | "We couldn't recover enough stable views. Film two slow circles at different heights and keep the product and a patterned surface in view." | Yes              |
| `E_SFM_DISCONNECTED`                                                                                | "Your video has a jump in it. Film in one continuous loop without cutting."                                                                 | Yes              |
| `E_TRAIN_DIVERGED`                                                                                  | "We couldn't build a clean model from this video. Film a full circle in even light and keep the product in view."                           | Yes              |
| `E_WORKER_LOST` / `E_INTERNAL`                                                                      | "Something went wrong on our side. We've been notified and your credit is back."                                                            | Yes              |
| `W_COVERAGE_BACK`, `W_COVERAGE_TOP`, `W_SFM_LOW_REGISTRATION`, `W_MAT_SCALE_UNAVAILABLE`, `W_SHINY` | Warnings shown on the product page; processing continues.                                                                                   | n/a              |

Every failure page links to the capture guide section that fixes it. Credits are refunded for all failures in v1 (the user is still learning to capture; refunds build trust). Track refund rate by code; revisit after launch.

---

## 11. Color engine: OKShift v1 (normative)

The same algorithm runs in TypeScript (`packages/colorway`, used live in the browser) and Python (`dyedrop_worker/color`, used for renders and baked Drop files). They must match (§11.6).

### 11.1 Color spaces

- Splat DC coefficient to display color: `rgb = clamp(0.5 + C0 * f_dc, 0, 1)`, with `C0 = 0.28209479177387814`. Inverse: `f_dc = (rgb - 0.5) / C0`.
- Treat `rgb` as sRGB-encoded. Use the standard piecewise sRGB ↔ linear transfer functions and Björn Ottosson's published linear-sRGB ↔ OKLab matrices (exact constants).

### 11.2 Colorway spec (`packages/schemas/colorway.json`)

```json
{
  "version": 1,
  "parts": {
    "<part_id>": { "hex": "#1C4E80", "lightness": "match" }
  }
}
```

- Parts not listed keep their original color. Locked parts may not appear (validation error).
- `lightness`: `"match"` (default: the part takes the target color's lightness, keeping its shading) or `"keep"` (only hue and chroma change; for subtle tints).
- `swatch_hex` on the colorway row defaults to the color of the largest edited part.

### 11.3 Reference color per part

For every Gaussian with membership ≥ 0.5 and opacity ≥ 0.1, convert its DC color to OKLab. The part's reference color `ref` is the opacity-weighted median of L, a and b, each computed separately. Store in `parts.ref_oklab`.

### 11.4 Recolor (per Gaussian i in an edited part, target color t in OKLab, membership m in [0, 1])

```
c = oklab(rgb_i)
if lightness == "match":
    ratio = clamp(c.L / max(ref.L, 0.08), 0.4, 1.6)
    L2 = clamp(t.L * ratio, 0, 1)
else:
    L2 = c.L
shade = clamp(L2 / max(t.L, 0.05), 0.5, 1.2)
a2 = t.a * shade + (c.a - ref.a) * K_TEX          # K_TEX = 0.25 keeps fabric texture variation
b2 = t.b * shade + (c.b - ref.b) * K_TEX
rgb2 = gamut_clip(oklab_to_srgb(L2, a2, b2))       # bisect chroma toward (L2, 0, 0), 12 steps, until in [0,1]^3
f_dc_out = lerp(f_dc_i, (rgb2 - 0.5) / C0, m)
for each higher-order SH coefficient k (3 channels):   # remove the old color's view-dependent tint
    g = mean(rest_k)
    rest_k_out = lerp(rest_k, (g, g, g), 0.8 * m)
```

- Gaussians whose label is a locked part always use m = 0.
- The Original colorway is the identity.
- **Why the lightness ratio:** shading in a photo is roughly multiplicative in linear light, and OKLab L is roughly the cube root of luminance, so a multiplicative shade becomes a ratio in L. Keeping the ratio keeps folds and shadows.
- **Known limitation:** big dark-to-light jumps (black upper → white) amplify noise and cannot recover detail lost in shadow. When |t.L − ref.L| > 0.5, the Studio shows: "Big jumps from dark to light can look flat. Check the preview from a few angles."

### 11.5 Dye sweep (normative)

Inputs: per-Gaussian colors for colorway A (current) and B (next), normalized height `h(i)` in [0, 1] (the up-coordinate of the Gaussian center mapped over the product's height), progress `u` in [0, 1] eased with ease-in-out cubic over duration D (default 0.9 s), band width β = 0.06.

```
level   = -β + u * (1 + 2β)
s(i)    = smoothstep(level - β, level + β, h(i))    # 0 below the dye line, 1 above
col(i)  = lerp(B(i), A(i), s(i))                    # below the line already shows B
edge(i) = 1 - |2 s(i) - 1|                          # 1 on the line
if Gaussian i is in a part edited by A or B:
    col(i).L += 0.06 * edge(i)                      # in OKLab: a thin bright "liquid edge"
```

Locked and unedited parts are identical in A and B, so they never change. Python renders and the browser use the same function.

**Browser implementation.** Preferred: run the sweep on the GPU through Spark's shader-modifier system with per-splat attributes (height, edited flag) and two color buffers. The reviewed Spark 2.4.0 documentation exposes `objectModifiers` / `worldModifiers`, Dyno shader graphs, and `updateGenerator()`. Confirm sidecar index correspondence and mutable-buffer invalidation on the pinned version in M4; documentation support is not performance evidence. Fallback: compute colors in a Web Worker with typed arrays and update the splat colors through Spark's documented update API each frame, using the lite asset on mobile; if a frame takes > 40 ms, update every other frame. Acceptance: ≥ 30 fps during the sweep on an iPhone 13-class phone with the lite asset (est.; measure in M6).

### 11.6 Parity tests

Python generates at least 10,000 deterministic random recolor vectors and 10,000 deterministic sweep vectors (random DC colors, SH rest, refs, targets, memberships, both lightness modes, and sweep inputs) into a checked-in JSON fixture. Both the Python and TypeScript test suites must reproduce the outputs within 1/255 per channel. CI fails on any mismatch, insufficient vector counts, or stale expected outputs. This CPU parity check alone does not pass M2: `bench-mini` and synthetic part mIoU remain separate GPU gates.

### 11.7 Planned upgrade (v1.5): palette-based editing

Chao and Gingold's September 2026 manuscript reparametrizes a pretrained 3DGS into view-space palette weights, which reduces edits bleeding across boundaries, adds per-palette tone curves, and bakes back to a standard 3DGS file that ordinary viewers can show. Evaluate it against OKShift on DyeBench after v1 ships. **Check the code's license before using it** (§15.2). If it wins on leakage and boundary bleed without hurting target accuracy, add it as an alternative engine behind the same colorway spec.

---

## 12. Rendering and shots (`render` jobs)

### 12.1 Render spec (`packages/schemas/render.json`)

```json
{
  "version": 1,
  "kind": "video",
  "preset": "dye_cycle",
  "aspect": "9:16",
  "colorway_ids": ["...", "..."],
  "background": { "type": "studio", "auto_from_colorway": true, "colors": [] },
  "shadow": true,
  "resolution": "1080p"
}
```

`kind`: `video` or `stills`. `background.type`: `solid`, `gradient`, `studio` or `transparent` (stills only). `resolution`: `720p`, `1080p`, or `4k` (stills only, Studio plan).

### 12.2 Presets

| Preset      | Camera                                                                                      | Duration            | Colorways | Use                        |
| ----------- | ------------------------------------------------------------------------------------------- | ------------------- | --------- | -------------------------- |
| `turntable` | 360° orbit at 15° elevation, constant speed, seamless loop                                  | 6 s                 | 1         | Product pages, loops       |
| `hero_push` | Three-quarter view, 15% dolly-in with a 20° arc, ease in-out                                | 4 s                 | 1         | Ads                        |
| `swoop`     | 120° arc rising from 5° to 35° elevation                                                    | 5 s                 | 1         | Reel openers               |
| `dye_cycle` | Turntable that dye-sweeps to the next colorway every 90° (1.5 s), looping back to the first | max(6 s, 1.5 s × n) | 2–8       | **The viral clip**         |
| `grid`      | 2×2 or 3×3 phase-synced turntables, one colorway per cell                                   | 6 s                 | 4 or 9    | Catalog and carousel posts |

Stills: front, three-quarter left, three-quarter right, side, back and 45° top-down, per colorway; PNG with alpha plus JPG on the chosen background.

Camera rules: vertical field of view 30° (product-photo look). Auto-frame the bounding sphere with a 1.2 margin in the narrower image dimension. Clamp elevations to the covered range from §10.2.5 (+10° tolerance); if a preset needs angles that weren't filmed, the Shots screen disables it and says why.

### 12.3 Output sizes

| Aspect | 1080p     | 720p     |
| ------ | --------- | -------- |
| 9:16   | 1080×1920 | 720×1280 |
| 1:1    | 1080×1080 | 720×720  |
| 4:5    | 1080×1350 | 720×900  |
| 16:9   | 1920×1080 | 1280×720 |

4K stills: 3840 px on the long side. Video at 30 fps.

### 12.4 Compositing

- Render RGBA (premultiplied) with gsplat in antialiased mode. Stills render at 1.5× and downscale with Lanczos.
- **Studio background:** a simulated cyclorama: vertical gradient that softens into a floor at 62% of frame height. With `auto_from_colorway`, the wall color uses the UI backdrop rule (§5.5) and the floor is OKLab L 0.88 at the same hue.
- **Contact shadow:** render the product's alpha from directly above (orthographic, looking down the up axis) into a 512×512 map. Blur it twice (σ = 3% of product radius at full strength, and σ = 12% at 40% strength) and add the two. Draw the ground plane (y = 0) with this map as a multiply texture, maximum darkness 35%.
- **Encoding:** ffmpeg, libx264, CRF 18, preset `slow`, `yuv420p`, BT.709 tags, `-movflags +faststart`. Also produce a 720p preview ≤ 8 MB for social previews.

### 12.5 Watermark (Free plan only)

The "dyedrop.com" wordmark, bottom-right, height 3.5% of the frame, white at 70% opacity with a soft 20% black shadow, 24 px from the edges. Burned into videos and stills. No end card. Paid plans: no watermark.

---

## 13. Drops: the viral surface

### 13.1 Publish job

The `publish` job (queue `batch`) bakes everything a Drop page needs into the public bucket, with content-hashed filenames and `Cache-Control: public, max-age=31536000, immutable`:

- One SPZ per published colorway (desktop and lite), recolored with the Python OKShift engine so baked files match the live editor exactly.
- `base.spz` + `parts.bin` (labels, memberships, heights) for the live dye sweep.
- `og.jpg` (1200×630): the published colorways side by side, studio background.
- `preview.mp4`: `dye_cycle`, 1:1, 720p, ≤ 8 MB.

### 13.2 Page behavior

- Show `og.jpg` as a poster immediately; lazy-load three.js + Spark; fade the splat in when ready.
- Load the lite asset on phones (small screen, or `navigator.deviceMemory` ≤ 4), desktop asset otherwise.
- Auto-rotate at 6°/s until the first interaction. Drag to orbit, pinch to zoom (zoom limited to 0.7×–1.6×), no panning.
- Tapping a swatch plays the dye sweep from the current colorway to the tapped one, and the page backdrop shifts with it (§5.5).
- Deep links: `?c=<colorway-slug>` opens a specific colorway. The share button uses the Web Share API (fallback: copy link) and adds `?c=` and `ref=share`.
- Poll (if enabled): "Vote for {colorway}" under the swatches. After voting, show percentages. One vote per persistent browser voter identity per Drop; voting again moves the vote. On the first vote, create a cryptographically random UUID in first-party localStorage scoped to that Drop (no cookie); the API computes `HMAC-SHA256(POLL_VOTER_SECRET, drop_id || voter_id)`. Keep this key stable for the poll lifetime; key rotation requires explicit identity migration or a new poll. The daily analytics hash is never used for votes. Clearing storage or switching browser can evade this best-effort anonymous limit; do not claim one human/one vote. Unique `(drop_id, voter_hash)` plus UPSERT enforces replacement across days. Require UUID shape, rate limit, and reject unrelated/unpublished colorways.
- Colorways with `is_concept = true` show "concept colorway".
- "Shop this product" appears only when `shop_url` is set (https only, `rel="noopener sponsored"`).
- Badge: "Made with Dyedrop. Make your own, free" linking to `/?ref=drop&d={slug}`. Always on Free and Creator; Studio can hide it.
- "Report" link in the footer (§15.3).
- Budgets: poster visible (LCP) ≤ 2.5 s on a mid-range phone over 4G; model interactive ≤ 4 s; initial JS ≤ 250 KB gzipped, excluding the lazily loaded 3D chunk.

### 13.3 Embed

```html
<iframe src="https://dyedrop.com/embed/{slug}" title="{title} in 3D"
        style="width:100%;aspect-ratio:4/5;border:0" loading="lazy" allow="web-share"></iframe>
```

Creator and Studio plans only. Same viewer and swatches, no header. Records `embed_view`.

### 13.4 Owner analytics (`/app/p/[id]/drop`)

Views, unique visitors, swatch taps per visitor, **"Which colorway people want"** (votes and taps per colorway, as a bar chart), shop clicks, "Make your own" clicks, top referrers, by day. The colorway demand chart is the feature brands pay for; give it the most prominent position.

### 13.5 Growth loops built into the product

1. Free videos carry the `dyedrop.com` watermark.
2. Every Drop page has the "Make your own" badge.
3. Polls give brands a reason to share their Drop widely (more votes = better decision).
4. The `dye_cycle` preset is the default for new renders, so the signature clip is what gets posted.
5. Social previews (`og:video`) autoplay the dye sweep in feeds that support it.

### 13.6 Launch playbook (for the human, not the agent)

- Before launch: 10–20 demo Drops of products you own or have written permission to use. Never use other brands' logos in public demos without permission.
- Post one `dye_cycle` clip a day on TikTok, Reels, X and LinkedIn using the "comment a colorway and I'll make it" format; reply to comments with new Drops.
- Recruit 3 agency design partners and 20 small brands from Shopify and Etsy communities for free Studio access in exchange for feedback and a public Drop.
- Launch on Product Hunt only after 50 real brand Drops exist.

---

## 14. Evaluation: DyeBench

DyeBench is both the quality gate in CI and the founder's research contribution (it can be written up and published).

### 14.1 Data

- **Synthetic** (`bench/synth`): headless Blender scripts generate 6 procedurally textured products (shoe-like, mug, bottle, bag, phone case, cap). Each has known part materials, a logo decal and text, and sits on the capture mat. Render a 200-frame handheld-style orbit at 1080p with mild camera shake and exposure drift. Also render ground-truth recolored versions for 3 target colorways per product from 24 held-out cameras, plus exact part masks. (Blender is used only as an offline tool; see §15.2.)
- **Real** (`bench/fixtures`): 12 products captured by the founder across footwear, bags and hard goods. For 4 of them, capture the same product bought in two real colors on the capture mat; the markers give both captures a shared coordinate frame, producing real ground-truth recolor pairs.

### 14.2 Metrics (on held-out views, 24 per product)

| Metric           | Definition                                                                                                                          |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| Reconstruction   | Masked PSNR, SSIM, LPIPS                                                                                                            |
| Target accuracy  | CIEDE2000 between the median color of the edited part in our render and in the ground-truth render (part mask from ground truth)    |
| Leakage          | Mean CIEDE2000 between original and edited renders over pixels outside every edited part (mask eroded 4 px), including locked parts |
| Boundary bleed   | Mean CIEDE2000 in the 4 px band just outside edited part boundaries                                                                 |
| Logo integrity   | SSIM on locked-part crops (original vs edited); OCR string match on synthetic text decals (choose an OCR library allowed by §15.2)  |
| View consistency | Increase in the standard deviation of the edited part's median color across views (edited minus original)                           |
| Part accuracy    | mIoU of lifted parts vs ground-truth part masks (synthetic)                                                                         |
| Cost             | Time per stage, peak VRAM, GPU-seconds, file sizes                                                                                  |

### 14.3 Gates and CI

Initial gates **(est.; recalibrate after the first full run and record in `BENCHMARKS.md`)**: synthetic masked PSNR ≥ 28 dB; median target ΔE2000 ≤ 6; mean leakage ≤ 1.5; boundary bleed ≤ 4; logo SSIM ≥ 0.97; view-consistency increase ≤ 1.0; part mIoU ≥ 0.75.

- `bench-mini` (2 synthetic products, `draft` profile) runs locally for relevant worker/color changes on the current RTX 4090. Optional 8 GB compatibility runs are separate evidence. Automated PR runs require a later budget/runner decision.
- Run the full benchmark locally on the 4090 when its milestone requires it; a nightly schedule is deferred until automation is explicitly enabled.
- Results go to `bench/results/{date}.json` and a table in `BENCHMARKS.md`. A regression of more than 5% on any metric fails CI.

---

## 15. Tech stack, licensing, security, testing

### 15.1 Stack (verify current stable versions and pin them)

| Layer                        | Choice                                                                | Notes                                                                                                                                                                                                                                                               |
| ---------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                          | Next.js (App Router), React, TypeScript, Tailwind CSS                 | Deployed on Vercel                                                                                                                                                                                                                                                  |
| 3D viewer                    | three.js + Spark (`@sparkjsdev/spark`)                                | Spark is MIT-licensed, by World Labs; 2.4.0 is the reviewed candidate; its example pairs three.js 0.180.0. Do not infer a compatibility floor or native-renderer suitability from that example. Compare supported viewer APIs in M4 and record the measured choice. |
| Auth, DB, Realtime           | Supabase                                                              | Local dev with the Supabase CLI                                                                                                                                                                                                                                     |
| DB access                    | pg (web), pg8000 (worker; BSD-3-Clause)                               | Migrations are plain SQL in `infra/supabase/migrations`                                                                                                                                                                                                             |
| Files                        | Cloudflare R2 via S3 API; MinIO locally                               | Public bucket behind a custom CDN domain                                                                                                                                                                                                                            |
| Payments                     | Stripe Checkout, Billing, Customer Portal, Stripe Tax                 |                                                                                                                                                                                                                                                                     |
| Email                        | Resend + React Email                                                  | Ready, failed, receipts, magic links                                                                                                                                                                                                                                |
| Analytics / errors           | PostHog / Sentry                                                      | Web and worker                                                                                                                                                                                                                                                      |
| Worker                       | Python 3.12, uv, PyTorch with CUDA, Docker + NVIDIA Container Toolkit | **Verify** the PyTorch/CUDA build supports Blackwell (RTX 5090) as well as Ampere and Ada                                                                                                                                                                           |
| Splat training and rendering | gsplat (Apache-2.0)                                                   | v1.5.3 is pinned in the optional M1 GPU lock. Tagged APIs take precedence over moving `main` docs; API and quality evidence are recorded separately.                                                                                                                |
| Camera poses                 | COLMAP 4.2.1 external CLI (BSD root)                                  | Global mapper is built in; invoke the external program because native dependencies exceed the root BSD license. No linked pycolmap.                                                                                                                                 |
| Segmentation                 | SAM 2 default; SAM 3 optional                                         | See license policy                                                                                                                                                                                                                                                  |
| Video                        | ffmpeg CLI                                                            |                                                                                                                                                                                                                                                                     |
| Markers                      | OpenCV ArUco/ChArUco (Apache-2.0)                                     |                                                                                                                                                                                                                                                                     |
| Tests                        | Vitest, Playwright, pytest                                            |                                                                                                                                                                                                                                                                     |

Optional, not on the v1 critical path: Spirula Studio as a future alternative. Its current license, patented build flags and reported memory figures must be independently checked before adoption; no Dyedrop measurements exist. Do not install it on the M0 critical path.

### 15.2 License policy (hard constraint)

- **Allowed anywhere:** MIT, Apache-2.0, BSD-2/3-Clause, ISC, MPL-2.0, zlib, CC0/Unlicense; reviewed permissive 0BSD, MIT-0, MIT-CMU (Pillow), Python-2.0, PSF-2.0 and PostgreSQL (including Python tooling and the CPU database fixture). Retain each upstream notice.
- **Allowed only as separate programs run on our servers, never linked into our code or shipped to users:** GPL/LGPL tools such as ffmpeg (a GPL build with libx264 is fine on this basis), Blender (synthetic data only) and Spirula Studio.
- **Server platform boundary:** the required NVIDIA CUDA/container/runtime components retain NVIDIA's terms and installed notices; they are inventoried separately from the application SPDX allowlist. This permits the specified local GPU stack, not arbitrary proprietary Python dependencies or image redistribution. Standard compiler runtime libraries bearing the GCC Runtime Library Exception retain their notices; that specific exception does not permit unrelated GPL/LGPL linking. Source-built OpenCV marker support disables video/GUI/IPP/LAPACK integrations; do not substitute an OpenCV wheel with bundled FFmpeg.
- **Custom model licenses** (for example Meta's SAM License for SAM 3.x): allowed only after reading the license text in the official repository and recording in `DECISIONS.md` that commercial SaaS use is permitted and which restrictions apply. If unsure, use SAM 2 (Apache-2.0).
- **Forbidden:** AGPL (for example Ultralytics YOLO) unless a commercial license is bought; anything non-commercial or research-only. Many 3DGS research repos, including the original Inria Gaussian Splatting code, are non-commercial. **Treat every research repo as forbidden until its license is checked.**
- **Data-only attribution exceptions:** the pinned caniuse-lite browser dataset (CC-BY-4.0), spdx-exceptions and spdx-ranges license metadata (CC-BY-3.0, with MIT for the latter code) are permitted with upstream notices retained in `THIRD_PARTY_NOTICES.md`. Version changes require review. Next image optimization stays disabled and optional sharp/libvips is excluded because linked LGPL libraries are outside the policy.
- **Patents:** never turn on build options that enable patented algorithms (for example Spirula Studio's `SS_ENABLE_PATENTED`) without legal review.
- `just check` (and optional CI) runs `license-checker` (npm) and `pip-licenses` (Python), checks all installed transitive packages including tool environments, and fails on unknown or disallowed identifiers. SPDX OR expressions pass only with an allowed option; AND expressions require every component. Separate-program/container obligations are inventoried in `docs/DEPENDENCIES.md`; application-package scanning is not a legal audit. Explicit local-development exception (2026-11-10, delegated by the user): unmodified MinIO may run as a separate loopback-only local service with its source and license retained. No linking, modified distribution or production exception is implied; production remains R2.

### 15.3 Security and privacy

- RLS on every table, with an automated test suite proving a user cannot read or write another workspace's rows.
- Private bucket is never public. Upload URLs expire in 1 h, download URLs in 10 min.
- Uploads ≤ 2 GB. The worker validates every file with `ffprobe` and runs ffmpeg with timeouts and memory limits inside the container. Transcode time is bounded to 600–7200 seconds using source duration, pixel count and HDR filter cost, with bounded decode/encode/filter threads. Decode failures and timeouts map to `E_VIDEO_INVALID`; COLMAP timeouts enter incremental fallback and terminal failures map to `E_SFM_LOW_REGISTRATION`, retaining logs.
- Rate limits on auth, public event and vote endpoints, and `segment` (10 per minute per user).
- Secrets only in environment variables. The shared worker role can read `jobs`, `products`, `assets`, `parts`, `colorways`, `renders`, `drops`, `usage_ledger`; it can update only job execution/progress/lock/error/timing columns and product status/scene/error columns. It cannot enqueue jobs, change workspace ownership, publish Drops, delete tenant rows, or mutate billing. Add narrowly scoped output-write operations with the vertical slices that need them. Application migrations run as `postgres` with closed default browser/service grants and explicit allowlisted access; platform-superuser operations remain trusted administration, not the application migration path.
- Drop pages store no raw IPs and set no cookies. Daily analytics identity uses a daily HMAC key derived from `VISITOR_HASH_SECRET` and is distinct from the opt-in persistent poll token (§13.2). Explain poll localStorage in privacy copy; key rotation does not reset ongoing poll identities. Product analytics (PostHog) run only inside the app, with consent where the law requires it (**verify** EU requirements before an EU launch).
- Terms require users to own, or be authorized to use, the products and marks they upload. Add a `reports` table (`id, drop_id, reason, details, reporter_email, status, created_at`) behind the "Report" link, an admin review queue, and a takedown action that unpublishes a Drop.
- Deleting a product deletes its files within 24 h (background job). Deleting an account deletes its workspaces.
- Strip EXIF and location metadata from anything public.

### 15.4 Testing and observability

- **Execution policy (2026-11-11):** the user has no GitHub Actions budget. Run milestone checks locally; hosted workflows are manual-only and are not an acceptance requirement. M0 requires observed local fast, browser, live-stack and GPU results, plus clean-checkout startup. Record the revision, platform, commands and limitations. Local results do not claim a remote Linux CI run. Direct local merges into `main` are authorized after checks pass; no PR is required.
- **Unit:** color engine parity (§11.6), schema validation, plan limits, slug generation, credit ledger math.
- **Worker:** pytest per stage on tiny fixtures; GPU tests marked and run locally, with an optional manually invoked self-hosted runner.
- **Integration:** `docker compose up` → upload a synthetic fixture through the API → wait for `ready` (`draft`) → create a colorway → render `dye_cycle` → publish → fetch the Drop page and assert Open Graph tags and that every asset returns 200.
- **End to end:** Playwright on mobile (390×844) and desktop (1440×900) viewports for: sign up, upload, Studio recolor, render, publish, view Drop, vote.
- **Observability:** Sentry in web and worker; structured JSON logs with `job_id`; per-stage timings and peak VRAM in `scene_meta`; an admin cost view that multiplies GPU-seconds by `GPU_HOURLY_COST_USD` per machine to show cost per product, per plan and per day.
- `docs/RUNBOOK.md`: restart and drain workers, requeue jobs, rotate keys, restore the database, unpublish a Drop.

---

## 16. Plans, credits and limits

Prices are hypotheses to test. Keep every number in `apps/web/lib/plans.ts` (one source of truth) and Stripe price IDs in env vars.

|                              | Free               | Creator, $29/mo     | Studio, $149/mo                        |
| ---------------------------- | ------------------ | ------------------- | -------------------------------------- |
| Product credits per month    | 1                  | 5                   | 25                                     |
| Extra credits                | —                  | $9 each             | $7 each                                |
| Colorways per product        | 3                  | 12                  | Unlimited                              |
| Video                        | 720p, watermark    | 1080p, no watermark | 1080p, no watermark                    |
| Stills                       | 1080 px, watermark | 2048 px             | 4K                                     |
| Renders per month (fair use) | 10                 | 100                 | 500                                    |
| Drops                        | Public             | Public, unlisted    | Public, unlisted, private; vanity slug |
| Embed                        | —                  | Yes                 | Yes                                    |
| Drop page badge              | On                 | On                  | Can hide                               |
| Quality profile              | standard           | standard            | standard or high                       |
| Seats                        | 1                  | 1                   | 3 (+$29 per extra seat)                |
| Queue priority               | Normal             | Normal              | High                                   |

- Annual billing: two months free. Paid annual subscribers still receive one monthly lot per credit month, not one grant per annual invoice. `invoice.paid` establishes paid-through eligibility and grants the first month; a daily scheduler grants later months within that paid interval, using a unique subscription/credit-period business key. Monthly invoices use the same period key. Each monthly lot expires at its credit-month end. Free periods use the original signup-day anchor (clamp short months without moving the anchor); retries cannot double grant.
- 1 product credit = 1 processed capture. Monthly lots follow the credit-period grant rules above (Free: signup-anniversary cron) and expire at credit-month end; purchased credits never expire. Spend order and expiry are enforced by credit lots and the transactional ledger in §8: earliest-expiring monthly first, then non-expiring purchase/refund/admin lots. Expired lots never contribute to availability.
- Terminal failed processing always refunds once in v1 (§10.4), including when the debited monthly lot expired during processing (§8). A transient retry does not debit or refund.
- Free requires a verified email before the first upload; one Free workspace per verified email.
- Downgrades never unpublish Drops. New renders follow the new plan's rules; embeds turn off below Creator.
- Unit economics: target GPU cost ≤ 20% of plan revenue per workspace; show an alert in the admin cost view when a plan exceeds it.

---

## 17. Milestones and acceptance criteria

Build and accept milestones in order. Do not start M1 until every M0 acceptance gate passes. Record unmet estimated targets in `docs/BENCHMARKS.md`; they remain unmet gates until corrected or explicitly waived by the human. Never mark a gate passed from code presence, simulated data, or a different device. An unavailable required GPU or unresolved external decision is a blocked/unverified gate, not permission to weaken it. Remote CI is optional under the user's local-validation decision in §15.4; do not claim a remote pass from local checks. Preserve inherited prototypes without treating them as later milestone completion.

| #   | Milestone                                                                                                                                                                                                              | Acceptance criteria                                                                                                                                                                                                                              |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| M0  | **Foundations:** monorepo, Docker Compose (Supabase CLI, MinIO, web, worker), migrations from §8, schema codegen, local checks (lint, typecheck, unit tests, license check), optional CI configuration, `DECISIONS.md` | `make dev` starts everything from a clean clone; `just check`, `just browser` and `just integration` pass locally; `nvidia-smi` works inside the worker container on the current RTX 4090 (local-validation and hardware decisions: 2026-11-11)  |
| M1  | **Reconstruction CLI:** `dyedrop-worker process --video in.mp4 --profile draft --out dir` runs §10.2.1–10.2.7; synthetic generator for 2 products                                                                      | Both synthetic fixtures pass the PSNR gate on `draft`; one real sneaker capture on the mat succeeds; timings and VRAM logged; killing the process mid-train and rerunning resumes from the checkpoint                                            |
| M2  | **Parts and color engine:** §10.2.8–10.2.9; OKShift in Python and TypeScript; dye sweep in both; `bench-mini`                                                                                                          | 10,000-vector parity passes; `bench-mini` gates pass; synthetic part mIoU meets its gate                                                                                                                                                         |
| M3  | **Render engine:** presets, compositing, contact shadow, watermark, encoding                                                                                                                                           | `dye_cycle` 9:16 1080p renders for a fixture; loop is seamless (mean ΔE2000 between first and last frame < 1); render time per frame logged                                                                                                      |
| M4  | **Web core:** auth, workspaces, product creation, resumable upload, job queue, processing page with Realtime progress, emails, viewer                                                                                  | Playwright: upload synthetic video → `ready` → model visible and orbitable on mobile and desktop viewports; viewer choice (Spark vs native three.js) recorded                                                                                    |
| M5  | **Studio:** parts panel, lock/unlock, tap-to-segment (`segment_part`), colorway CRUD, live recolor, dye sweep, backdrop shift                                                                                          | Recolor visible ≤ 100 ms after a swatch tap with 500k splats on desktop (est.); sweep ≥ 30 fps on an iPhone 13-class phone with the lite asset (est.); segmentation round trip ≤ 5 s on the 4090 (est.)                                          |
| M6  | **Shots and Drops:** render builder, downloads (single and zip), publish job, Drop page, embed, Open Graph, poll, events, analytics, share, concept labels, report                                                     | Drop page Lighthouse mobile performance ≥ 80; social card preview renders in X and LinkedIn validators; one vote per persistent browser identity per Drop across days enforced (anonymous-limit caveat §13.2); events visible in owner analytics |
| M7  | **Billing:** Stripe plans, credit ledger, limits, watermark rules, portal, idempotent webhooks                                                                                                                         | Stripe test mode: upgrade, downgrade, cancel, failed payment, credit purchase; Free cannot exceed limits; failed jobs refund                                                                                                                     |
| M8  | **Hardening:** admin, rate limits, RLS tests, deletion and retention jobs, Sentry, runbook, legal page drafts (Terms, Privacy, Acceptable Use; marked for human and lawyer review), cost view                          | RLS suite passes; killing a worker mid-job leads to automatic resume; 200 concurrent Drop viewers served from the CDN without app-server errors                                                                                                  |
| M9  | **Launch kit:** landing page with a live demo Drop, capture guide with a 20 s example clip, capture mat PDFs, 10 demo Drops, invite-only toggle                                                                        | Human sign-off                                                                                                                                                                                                                                   |

---

## 18. Roadmap after v1

- **v1.1:** "Notify me when this drops" email capture on Drop pages (brand-owned lead lists with consent; a strong paid feature). Shopify app that pushes stills and videos to product media (**verify** current Shopify media APIs). In-browser capture coach with live speed and blur feedback.
- **v1.5:** palette-based engine (§11.7); gloss and matte control; pattern and texture swap per part; batch upload for many SKUs; brand kits (saved palettes, Drop page fonts and colors).
- **v2:** relighting (desktop light-stage research track); mesh and GLB export for AR; AR view on Drop pages; public API for agencies.

---

## 19. Risks, legal and naming

### 19.1 Risks

| Risk                                     | Mitigation                                                                                                                                      |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| Users film badly and processing fails    | Capture guide, capture mat, specific error messages, automatic refunds, capture report                                                          |
| Shiny, transparent or very thin products | Scoped out of v1; `W_SHINY` warning; guide says so up front                                                                                     |
| Dark-to-light recolors look flat         | Warning in Studio; evaluate intrinsic (albedo/shading) decomposition research for v1.5                                                          |
| A viral spike floods the GPU queue       | Honest ETAs, invite-only toggle, same worker image can burst to rented cloud GPUs                                                               |
| Large 3D-capture apps add recoloring     | Compete on the workflow brands pay for: colorways, Drops, polls, demand analytics and the dye-sweep format, not on reconstruction quality alone |
| Free tier costs too much                 | 1 credit per month, verified email, cost alerts per plan                                                                                        |

### 19.2 Legal

- Terms: users must own or be authorized to use the products and trademarks they upload. Takedown process via the report flow.
- Truth in advertising: unreleased colors are labeled "concept colorway" on Drops. When a user downloads renders of a concept colorway, show: "This colorway isn't marked as available. If you advertise it, label it as a concept or preorder."
- Founder: check your employment agreement about side projects and IP before building on employer time or equipment, and before using agency clients' products.
- Terms, Privacy Policy and Acceptable Use drafts need human and lawyer review before launch.

### 19.3 Name

**Dyedrop**: "dye" for color, "drop" for streetwear launch culture and for the dip-in-dye effect. Short, sayable, and usable as a verb ("dyedrop it"). Not yet checked: domain, USPTO and EUIPO trademarks, app stores, social handles. Names already in use in or near this space and therefore avoided: EveryHue (beauty brand), SpinShot (360° photography turntables), Swapshot (video game; a Royal Mail photo app). Fallbacks if Dyedrop is taken: Spindye, Twinshot, Colordip.

---

## Appendix A. Environment variables

```
# web
NEXT_PUBLIC_SITE_URL=https://dyedrop.com
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=
DATABASE_URL=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_PRIVATE=dyedrop-private
R2_BUCKET_PUBLIC=dyedrop-public
PUBLIC_ASSET_BASE_URL=https://cdn.dyedrop.com
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
STRIPE_PRICE_CREATOR_MONTHLY=
STRIPE_PRICE_CREATOR_YEARLY=
STRIPE_PRICE_STUDIO_MONTHLY=
STRIPE_PRICE_STUDIO_YEARLY=
STRIPE_PRICE_STUDIO_SEAT=
STRIPE_PRICE_CREDIT_CREATOR=
STRIPE_PRICE_CREDIT_STUDIO=
RESEND_API_KEY=
EMAIL_FROM="Dyedrop <hello@dyedrop.com>"
NEXT_PUBLIC_POSTHOG_KEY=
NEXT_PUBLIC_POSTHOG_HOST=
SENTRY_DSN=
INTERNAL_NOTIFY_SECRET=
VISITOR_HASH_SECRET=
POLL_VOTER_SECRET=

# worker
WORKER_ID=
WORKER_QUEUES=batch,interactive
WORKER_PROFILES=draft,standard
DATABASE_URL=
R2_ACCOUNT_ID=
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
R2_BUCKET_PRIVATE=dyedrop-private
R2_BUCKET_PUBLIC=dyedrop-public
INTERNAL_NOTIFY_URL=
INTERNAL_NOTIFY_SECRET=
MODEL_CACHE_DIR=/models
SEGMENTER=sam2        # sam3 requires explicit license/weight setup
GPU_HOURLY_COST_USD=0
SENTRY_DSN=
```

## Appendix B. Capture guide copy (final, user-facing)

**Film your product in 45 seconds**

1. Pick a product with a matte or satin finish. Glass, mirrors and chrome don't work yet.
2. Put it on the Dyedrop mat, or on a patterned surface like a newspaper. Don't touch it while filming.
3. Use soft, even light: near a window on a cloudy day, or a room with the lights on. Avoid hard shadows.
4. Set your camera to 1080p or 4K at 30 fps. Tap and hold on the product to lock focus and exposure. Don't zoom.
5. Walk two slow circles around it. First at table height looking slightly down, then higher, looking down at about 45°. Keep the product about half the frame.
6. Take 30–60 seconds. Slower is better.

Then upload. You'll get an email when it's ready.

## Appendix C. Capture mat

Generate the A4 and US Letter PDFs with `dyedrop-worker capture-mat`. It also writes the A4 SVG and PNG for the offline synthetic generator. Print one mat at actual size and measure the bar with a ruler. A long sneaker can sit beside the sheet on the same flat table. Keep at least two complete markers visible across the orbit. Record recovered marker and corner counts and fit residuals on the real capture. A plane-only result has no metric scale. The real sneaker acceptance capture uses A4 as specified in its checklist.

- 16 ArUco markers (`DICT_5X5_100`, 25 mm) around the border and a 120 × 120 mm central texture. A4 uses IDs 0–15. US Letter uses IDs 16–31, with end rows moved inward for the shorter sheet.
- A 50 mm scale bar so users can check the print wasn't scaled ("Print at 100%").
- A small "dyedrop.com" wordmark in one corner, readable in users' behind-the-scenes clips.
- The worker knows the marker layout and size, giving metric scale and the ground plane (§10.2.4–10.2.5).

## Appendix D. Auto-part prompts by category

For categories with several mask nouns, run each and keep the mask set with the highest score.

| Category              | Product mask prompt(s)          | Part prompts                                          | Auto-locked prompts |
| --------------------- | ------------------------------- | ----------------------------------------------------- | ------------------- |
| Footwear              | shoe                            | upper, sole, midsole, laces, tongue, heel tab, lining | logo, text          |
| Bag                   | bag                             | body, strap, handle, zipper, flap, trim               | logo, text, label   |
| Apparel accessory     | hat, cap, beanie, belt, scarf   | crown, brim, band, buckle                             | logo, text, label   |
| Drinkware             | bottle, mug, cup, tumbler       | body, lid, cap, handle, sleeve                        | logo, text, label   |
| Homeware              | vase, lamp, bowl, object        | body, base, lid, handle, shade                        | logo, text, label   |
| Electronics accessory | phone case, headphones, speaker | body, button, cushion, band, grille                   | logo, text          |
| Other                 | product                         | none (automatic mask generation only)                 | logo, text, label   |

## Appendix E. References (independently checked 2026-11-10)

Research notes, upstream license boundaries and dated version evidence live in [docs/RESEARCH.md](docs/RESEARCH.md). Papers inform future work; reading a paper does not authorize its code or weights.

- Chao and Gingold, [Reparametrizing 3D Gaussian Splatting for Real-Time Palette-based Color and Luminance Editing](https://arxiv.org/abs/2609.03897), submitted September 3, 2026. Treat venue claims separately from the verified arXiv record.
- Chao and Gingold, [ColorGradedGaussians](https://arxiv.org/abs/2604.01551), April 2, 2026. Related prior manuscript, not independent quality evidence.
- Lanvin et al., [Intrinsic decomposition and editing of 3D Gaussian splats](https://arxiv.org/abs/2606.31637), June 30, 2026. Research direction only; implementation license not approved.
- [COLMAP releases](https://github.com/colmap/colmap/releases) and [pycolmap API](https://colmap.github.io/pycolmap/pycolmap.html): 4.2.1 reviewed; 4.2.0 adds global-mapper component handling.
- [gsplat v1.5.3 tagged rasterization source](https://github.com/nerfstudio-project/gsplat/blob/v1.5.3/gsplat/rendering.py) and [Apache-2.0 license](https://github.com/nerfstudio-project/gsplat/blob/v1.5.3/LICENSE).
- [Spark](https://github.com/sparkjsdev/spark), [SplatMesh modifiers](https://sparkjs.dev/docs/splat-mesh/) and [MIT license](https://github.com/sparkjsdev/spark/blob/main/LICENSE).
- [SAM 3 repository](https://github.com/facebookresearch/sam3) and [SAM License](https://github.com/facebookresearch/sam3/blob/main/LICENSE); [SAM 2 Apache-2.0 license](https://github.com/facebookresearch/sam2/blob/main/LICENSE).
- [SuperSplat Editor 3.0 announcement](https://blog.playcanvas.com/new-in-supersplat-editor-3-0-rebuilt-on-webgpu/) and [selection color controls](https://developer.playcanvas.com/user-manual/supersplat/editor/color-and-appearance/): selection-based grading already exists. Dyedrop differentiates through capture-to-colorways, protected parts, renders and demand-testing Drops; recoloring alone is not unique.
