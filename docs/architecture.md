# Architecture

## Overview

```mermaid
flowchart LR
    user([Browser]) -- HTTPS --> nginx
    desktop([Electron client]) -- HTTPS /api --> nginx
    subgraph compose [Docker Compose]
        nginx[nginx<br/>static frontend + /api proxy] --> backend[backend<br/>FastAPI]
        backend --> pg[(PostgreSQL 16)]
        worker[parser-worker<br/>APScheduler + parsers] --> pg
    end
    worker -- "1 request / 3 s" --> stores[(DNS · Citilink · Regard)]
```

| Container | Image | Role |
|---|---|---|
| `postgres` | `postgres:16-alpine` | data; not published outside the compose network |
| `backend` | `buildcheck-backend` (entrypoint `api`) | migrations + bootstrap on start, then the REST API on :8000 |
| `parser-worker` | same image (entrypoint `parser-worker`) | daily price update and runs queued by the administrator |
| `nginx` | built from `buildcheck-frontend` | serves the SPA, proxies `/api/`, terminates TLS |

The desktop client bundles the same frontend build and calls the same API, so there is
one code base for the UI and one account for both.

## Backend layout (`buildcheck-backend`)

```
app/
  main.py            application factory, CORS, error handlers
  config.py          settings from environment variables
  db.py              engine, session, declarative Base
  security.py        argon2 password hashing, JWT
  errors.py          domain errors -> HTTP status codes
  models/            SQLAlchemy ORM models
  schemas/           Pydantic v2 request/response models; specs.py = typed characteristics
  compat/            compatibility engine (pure Python, no database)
    base.py          Part, Finding, Issue, RuleConfig, BuildContext, BaseRule
    engine.py        CompatEngine, CompatReport
    rules/           one class per rule + the ALL_RULES registry
  services/          business logic: users, catalog, prices, compat, builds, recommendations, admin
  api/               routers: health, auth, catalog, configurator, builds, admin; deps.py
parsers/
  base.py            BaseParser: fetch -> parse -> normalize -> save, run journal
  http.py            Fetcher: robots.txt, rate limit, browser pages via Obscura (CDP)
  obscura.py         starts / stops Obscura for a parser run
  stealth.py         playwright-stealth evasions installed in the browser context
  normalizer.py      MPN / price normalization, matching products across stores
  registry.py        store code -> parser class
  scheduler.py       ParserScheduler: daily job + queue of requested runs
  run.py             command-line entry point for a manual run
  dns/ citilink/ regard/ one module per store (regard: plain HTTP, Next.js __NEXT_DATA__ state)
  dns/catalog_import.py  new components from DNS listings -> seed/dns_catalog.json or the
                         database (admin run, trigger "catalog"); specs: dns/specs.py
seed/                demo catalogue (JSON), reference builds, idempotent loader
alembic/             migrations
tests/               pytest (real PostgreSQL), HTML fixtures for parsers
```

Request path: router → `Services` (per-request container, one DB session) → service →
ORM / engine. Services raise `DomainError` subclasses; `main.py` turns them into
`{"detail": "<Russian message>"}` with the right status code.

## Data model

```mermaid
erDiagram
    users ||--o{ builds : owns
    users ||--o{ refresh_tokens : has
    builds ||--o{ build_items : contains
    components ||--o{ build_items : "used in"
    categories ||--o{ components : groups
    components ||--o{ offers : "priced by"
    parser_runs ||--o{ parser_errors : logs

    users { int id PK  string email UK  string password_hash  string role  timestamptz consent_at  timestamptz created_at }
    refresh_tokens { int id PK  int user_id FK  string jti UK  timestamptz expires_at  timestamptz revoked_at }
    categories { string code PK  string name  int sort_order }
    components { int id PK  string category FK  string brand  string model  string mpn  string mpn_normalized UK  jsonb specs  bool is_demo }
    offers { int id PK  int component_id FK  string store  numeric price  bool in_stock  string url  bool is_demo  timestamptz updated_at }
    builds { int id PK  int user_id FK  string name  string share_token UK  timestamptz created_at  timestamptz updated_at }
    build_items { int id PK  int build_id FK  int component_id FK  int qty }
    compat_rules { int id PK  string code UK  text description  string severity  bool enabled  jsonb params }
    parser_runs { int id PK  string store  string trigger  string status  timestamptz started_at  timestamptz finished_at  int items_processed  int errors_count }
    parser_errors { int id PK  int run_id FK  text message  string url  timestamptz created_at }
```

Notes:

- `offers` has one row per (component, store). `is_demo` marks seed prices that no real
  parser run has confirmed yet.
- `components.specs` is validated by the category's Pydantic model
  (`app/schemas/specs.py`) and indexed with GIN for characteristic filters.
- Deleting a user cascades to builds, build items and refresh tokens (account erasure).

### Characteristics by category

Required fields are in **bold**; the rest are optional and refine the checks.

| Category | Fields |
|---|---|
| cpu | **socket**, **tdp**, **mem_type** (list), cores, threads, max_power, igpu, generation, cooler_included |
| motherboard | **socket**, **form_factor**, **mem_type**, **mem_slots**, **max_mem**, chipset, m2_slots, sata_ports, max_mem_speed, bios_update_for |
| ram | **type**, **modules**, **capacity** (kit total, GB), speed, height_mm |
| gpu | **length_mm**, **tdp**, **recommended_psu**, slots, power_connector, vram_gb |
| psu | **wattage**, **form_factor**, efficiency, pcie_8pin, has_12v_2x6, modular |
| case | **supported_mb_form_factors**, **max_gpu_length_mm**, **max_cooler_height_mm**, **psu_form_factor** (list), supported_radiators_mm, drive_bays_25, psu_included |
| cooler | **supported_sockets**, **height_mm**, type (air / aio), tdp_rating, radiator_mm |
| storage | **interface** (M.2 NVMe / M.2 SATA / SATA), capacity_gb, form_factor |

## Compatibility engine

`CompatEngine.check(parts)` builds a `BuildContext`, runs every enabled rule and returns
a `CompatReport` (issues sorted errors first). A rule is a `BaseRule` subclass with a
`code`, a Russian `description`, a default severity, default parameters and a `check`
method that returns findings (message + involved component ids). Rules never touch the
database and return nothing when a part or an optional field they need is absent.

The administrator can switch a rule off, change its severity or parameters; the settings
are stored in `compat_rules` and loaded per request by `CompatService`.

A build is **compatible** when the report has no errors.

### Errors

| Code | Fires when | Parameters |
|---|---|---|
| `cpu_mb_socket` | CPU socket ≠ motherboard socket | |
| `cpu_mb_mem_type` | the CPU does not support the board's memory generation | |
| `ram_mb_type` | a memory kit's type ≠ the board's memory type | |
| `ram_slots` | total memory sticks > memory slots on the board | |
| `ram_capacity` | total memory > the board's maximum | |
| `mb_case_form_factor` | the case does not take the board's form factor | |
| `gpu_case_length` | GPU length (+ clearance) > the case limit | `clearance_mm` = 0 |
| `cooler_case_height` | air cooler height (+ clearance) > the case limit | `clearance_mm` = 0 |
| `cooler_case_radiator` | the case has no mount for the AIO's radiator size | |
| `cooler_cpu_socket` | the cooler has no mounting for the CPU socket | |
| `psu_case_form_factor` | the case does not take the PSU's form factor | |
| `psu_wattage` | PSU wattage < estimated load | `base_load_w` = 75, `cpu_tdp_factor` = 1.3 |
| `storage_m2_slots` | M.2 drives > M.2 slots on the board | |
| `storage_sata_ports` | SATA drives > SATA ports on the board | |
| `no_video_output` | CPU without integrated graphics and no graphics card | |
| `category_limit` | more than one CPU / board / PSU / case / cooler / GPU | `single_categories` |

Estimated load = CPU peak power (`max_power`, else `tdp × cpu_tdp_factor`) + GPU board
power + `base_load_w`.

### Warnings

| Code | Fires when | Parameters |
|---|---|---|
| `psu_recommended` | PSU covers the load but is below the GPU vendor's recommendation | |
| `psu_headroom` | load is above `max_load_percent` of the PSU wattage | `max_load_percent` = 80 |
| `cooler_tdp` | cooler rating < CPU TDP | |
| `bios_update` | the board may need a BIOS update for this CPU generation | |
| `ram_single_module` | a single memory stick (single-channel mode) | |
| `ram_speed` | memory speed > the board's maximum | |
| `gpu_power_connector` | the PSU lacks the power plugs the GPU needs | |
| `missing_cooler` | CPU sold without a cooler and no cooler in the build | |
| `incomplete_build` | a required category is missing | `required_categories` |

The three PSU rules are mutually exclusive, in the order `psu_wattage` →
`psu_recommended` → `psu_headroom`.

### Reference builds

`seed/reference_builds.json` holds five builds with their expected issues (2 compatible,
3 with different errors, 11 expected errors in total). `tests/test_seed.py` runs the
engine on them and asserts both exact equality per build and the acceptance metric
(≥ 95 % of expected errors found, no false errors).

## Prices and recommendations

- `PriceService.calculate` returns, for a set of parts: every store's offer per part, the
  cheapest in-stock offer per part, a total per store (with the number of missing parts)
  and the cheapest total mixing stores.
- Demo offers (`is_demo`) are never shown; every real offer of the three stores is.
- `RecommendationService.recommend` takes the current build and a category, checks every
  candidate of that category as a *replacement* with the engine, and returns compatible
  parts first, cheapest first, with the reasons for incompatible ones. It is rule-based;
  no machine learning.

## Parsers

```
BaseParser.run()
  for each start URL (up to PARSER_MAX_PAGES_PER_RUN):
      fetch      -> Fetcher: robots.txt (optional), 1 request / PARSER_DELAY_SECONDS per host,
                    plain HTTP or Obscura + stealth evasions; an anti-bot page raises ParserBlocked
      parse      -> store module: HTML -> list[RawOffer]            (no network, no DB)
      normalize  -> Normalizer: price, match with a catalogue component by MPN,
                    fallback brand + model; a used / markdown item is skipped
                    ("товар не новый") for every store and for file imports
      save       -> upsert offers(component, store), is_demo = false
  every problem  -> parser_errors; status = success | partial | failed
```

- **Adding a store**: a new package with a `BaseParser` subclass (`store`, `start_urls`,
  `parse`) and one `register()` line in `parsers/registry.py` (plus the store code in the
  `STORES` constant and its CHECK constraints). The pipeline, journal and scheduler stay
  untouched.
- **Matching** (`parsers/normalizer.py`): MPN normalized to upper case without
  spaces/dashes/slashes/dots → exact match; then MPN-looking tokens inside the store
  title; then brand + model (exact key, then "all catalogue tokens present in the title"
  with a guard against variants such as *Ti* / *Super* / *XT*). Products that are not in
  the catalogue are skipped.
- **Isolation**: each store runs separately; `ParserScheduler.execute` catches everything,
  so one failing parser cannot stop the others. Runs left "running" by a restart are
  closed as failed on the next start.
- **Regard** (`parsers/regard/parser.py`, `needs_browser = False`): one search
  `https://www.regard.ru/catalog?search=<brand model>` per catalogue component, stalest
  prices first; products come from `props.initialState.listing.data[*].pages[*].data`
  (`title`, `vendor`, `vendorcode` split into part numbers by `vendor_codes()`, `price`,
  `show_flag` = 1 in stock). Products without a price (archived) and "уценка" / "б/у"
  titles are skipped; an empty search is not an error. Regard answers HTTP 429 when asked
  too often; the parser pauses and slows down.
- **What is stored**: price, availability, link. Descriptions and images
  are never collected.
- **No evasion**: no captcha solving, no stealth patches, no proxies. A blocked store is a
  failed run in the journal and keeps its last saved prices.

## Frontend and desktop

- `buildcheck-frontend`: React + TypeScript + Vite, TanStack Query, React Router. API
  types are generated from `docs/openapi.json` (`npm run gen:api`). The configurator
  re-evaluates the build (`POST /api/configurator/evaluate`) after every change and marks
  conflicting parts.
- `buildcheck-desktop`: Electron main process serves the built frontend from
  `app://buildcheck/` with an SPA fallback; the preload exposes
  `window.buildcheckDesktop = { isDesktop, apiBaseUrl, openSettings }`, which the
  frontend uses to pick the API address.

## Security

- HTTPS everywhere; HTTP only redirects (and serves the ACME challenge).
- Passwords: argon2id. Access token 15 min, refresh token 30 days with rotation and
  server-side revocation.
- CORS: explicit origin list, no credentials (tokens travel in the header).
- Builds are private to their owner (other users get 404); public access only through
  the unguessable share token, read-only.
- 152-FZ: consent checkbox at registration (stored as `users.consent_at`), a policy
  page, account deletion with all data from the profile.
