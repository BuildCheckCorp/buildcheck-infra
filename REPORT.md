# Report

State of the BuildCheck prototype at the end of the autonomous implementation run
(27 November 2026). Decisions and their reasons are in [DECISIONS.md](DECISIONS.md).

## Summary

All eleven stages of the task are implemented. From `buildcheck-infra`, one command —
`docker compose up --build` — starts the whole system from a clean state: migrations,
compatibility-rule settings, the administrator from the environment, the demo catalogue
and five reference builds. All automated tests pass. Two of the three store parsers
cannot collect real prices because the stores refuse automated clients; this is the main
limitation and is described under [Parsers](#parsers).

| Definition of Done | Status |
|---|---|
| `docker compose up --build` from a clean state starts everything, the frontend opens, the seed is loaded, the admin is created from `.env` | **Done** — verified after `docker compose down -v` |
| All tests green (pytest, vitest, Playwright) | **Done** — 218 + 130 + 24, see [Tests](#tests) |
| Five reference builds checked correctly (≥ 95 %) | **Done** — 100 %: 11 of 11 expected errors found, no false errors |
| README, `.env.example`, clean history in each of the 4 repositories; `DECISIONS.md`, `REPORT.md`, class diagram (`.md`, `.svg`, `.png`) in `buildcheck-infra` | **Done** |

## What was built

| Stage | Result |
|---|---|
| 1. Skeletons, compose, database, Alembic, health check | 4 local git repositories; compose stack `postgres`, `backend`, `parser-worker`, `nginx`; `/api/health` |
| 2. Models, migrations, seed | 11 tables; demo catalogue of **82** real components (14 CPUs, 11 motherboards, 10 memory kits, 9 graphics cards, 9 PSUs, 9 cases, 10 coolers, 10 drives; AM5, AM4, LGA1700, LGA1851; DDR4, DDR5) with 234 demo offers in three stores; 5 reference builds |
| 3. Compatibility engine | **25 rules** (16 errors, 9 warnings), admin-tunable; every rule covered by tests |
| 4. REST API | accounts with JWT access + rotating refresh tokens, catalogue with filters, live check, prices, recommendations, builds, public links; OpenAPI exported to `docs/openapi.json` |
| 5. Parsers | `BaseParser` pipeline, three store modules, normalizer, scheduler with a run queue, journal, fixture tests |
| 6. Admin API | manual updates (all stores / one), run journal with errors, rule management, trusted Ozon sellers |
| 7. Frontend | configurator with live check and conflict marks, price table, catalogue, builds, auth, public build page, admin panel; types generated from `openapi.json`; light and dark themes |
| 8. Desktop client | Electron application; NSIS installer **built on this machine**: `buildcheck-desktop/release/BuildCheck-Setup-0.1.0.exe` (82 MB) |
| 9. End-to-end tests | Playwright in a container, Chromium and Firefox |
| 10. HTTPS, backups, docs, review | self-signed certificate in development + certbot guide; `backup.sh`; READMEs; `docs/API.md`, `docs/architecture.md`; code review of the backend with fixes |
| 11. Class diagram | `docs/class-diagram.md` + `.svg` + `.png`, rendered with `minlag/mermaid-cli` |
| 12. Polish (added by the owner) | partly done, see [Polish](#polish) |

Screenshots of the real application are in [`docs/screenshots/`](docs/screenshots).

## Tests

| Suite | Where | Result |
|---|---|---|
| Backend, `pytest` | container + throwaway PostgreSQL | **218 passed** |
| Backend lint, `ruff check` | container | clean |
| Frontend, `vitest` | clean `node:22-alpine` container (`npm ci`) | **130 passed**; `tsc` strict + `vite build` clean |
| Desktop, Node test runner | host | **7 passed** |
| End-to-end, Playwright | container against the running stack | **24 passed** (12 tests × Chromium and Firefox) |

The main e2e scenario: registration (consent is required) → CPU + mismatching
motherboard → the conflict is reported and both parts are marked → the motherboard is
replaced → the conflict disappears → prices and the minimum total are shown → the build
is saved → an anonymous visitor opens the public link `/b/{token}`.

`e2e/tests/keyboard.spec.ts` repeats the main actions with the keyboard only (Tab,
Shift+Tab, Enter, Space, arrows, Esc): skip link, picking/replacing/removing parts in the
picker, login, the account menu, admin tabs, the catalogue card dialog. On every public
screen and in the admin rules table each Tab stop must show a focus ring, have an accessible
name and be on screen; focus must never fall back to `<body>` after an action.

How to run everything: see the "Tests" section of [README.md](README.md).

## Reference builds

Defined in `buildcheck-backend/seed/reference_builds.json`, checked by
`tests/test_seed.py`, and available in the running system as public links.

| Build | Link | Expected and actual result |
|---|---|---|
| Gaming build on AM5 | `/b/demo-ok-am5-gaming` | compatible, no issues |
| Intel Arrow Lake build | `/b/demo-ok-intel-arrow-lake` | compatible, no issues |
| Platform mix-up | `/b/demo-bad-platform-mix` | 4 errors: `cpu_mb_socket`, `cpu_mb_mem_type`, `ram_mb_type`, `ram_slots` |
| Parts too large for a compact case | `/b/demo-bad-sff-overflow` | 4 errors: `mb_case_form_factor`, `gpu_case_length`, `cooler_case_height`, `psu_case_form_factor` |
| Weak PSU and too many drives | `/b/demo-bad-power-and-storage` | 3 errors: `cooler_cpu_socket`, `psu_wattage`, `storage_m2_slots`; 1 warning: `gpu_power_connector` |

Metric: expected error issues (rule code + exact set of involved parts) found by the
engine — **11 of 11 = 100 %** (target ≥ 95 %); false errors on any build — **0**. Per-build
equality of the full issue list, warnings included, is asserted as well.

## Performance

Measured by `e2e/tests/performance.spec.ts` on the development machine (Windows 11,
Docker Desktop, 12 logical CPUs), through nginx over HTTPS, with the demo catalogue.

| Requirement | Limit | Chromium | Firefox |
|---|---|---|---|
| Configurator load, cold cache (5 runs: min / median / max) | 4 000 ms | 141 / 144 / 147 ms | 181 / 199 / 228 ms |
| `POST /api/compat/check`, 8-part build (30 runs: median / p95 / max) | 1 000 ms | 8 / 9 / 9 ms | 9 / 11 / 12 ms |
| `POST /api/configurator/evaluate` (check + prices), 8 parts | 1 000 ms | 9 / 11 / 11 ms | 9 / 11 / 11 ms |
| Click on a part → verdict on screen (picker closing, 150 ms debounce, request, render) | 1 000 ms | 513 ms | 479 ms |

Both requirements are met. The server-side check has a margin of two orders of
magnitude; the end-to-end figure in the browser uses about half of the allowed second,
most of it being the picker's closing animation and the debounce. Frontend
bundle: 306 kB JavaScript (98 kB gzip) + 34 kB CSS; the admin section is a separate
17 kB chunk.

These numbers are for a local machine and a catalogue of 82 components. The check itself
does not depend on catalogue size; recommendations evaluate every candidate of one
category, so they grow linearly with it (not measured beyond the demo data).

## Parsers

Live runs were made from the owner's network on 26–27 November 2026 with headless
Chromium, one request per 3 seconds per site. Per the owner's instruction robots.txt
checking was switched off for these runs (`PARSER_RESPECT_ROBOTS=false` in the local,
uncommitted `.env`); the shipped default keeps it on.

| Store | Status | What happened |
|---|---|---|
| **Citilink** | **Works** | Final run, started from the admin panel on a freshly created database and executed by the `parser-worker` container: status `success`, **21 of 82** catalogue components received a real price, 0 errors, 82 search requests in 357 s. The other 61 components were not found by a model-name search (not sold by Citilink, or listed under a name the matcher does not accept); they keep demo prices. By category: 10 CPUs, 6 drives, 2 coolers, 1 motherboard, 1 memory kit, 1 case; no graphics cards or PSUs matched. Earlier runs: 3 matches when walking category pages; 0 when the browser User-Agent was overridden (see below). | |
| **DNS** | **Blocked** | The very first request (a catalogue category) is answered with `HTTP 401` and an anti-bot page ("HTTP 403" in the title). The home page and search behave the same. The run is recorded as `failed` with one error in the journal; DNS keeps its demo prices. |
| **Ozon** | **Blocked** | Every page, the home page included, is answered with `HTTP 403` and the anti-bot page "Похоже, нет соединения". The run is recorded as `failed`; Ozon keeps its demo prices. |

What this means in practice: the application is fully usable, but only Citilink prices
can become real; DNS and Ozon prices stay demo (and are labelled "демо" everywhere).

Things learned on the way (all fixed and covered by tests):

1. Replacing the browser's User-Agent with a different "ordinary" Chrome string made
   Citilink serve pages without products (the claimed version contradicted the real
   engine). The browser now keeps its own User-Agent.
2. Walking category listings matched only 3 of 82 catalogue components, so Citilink is
   now searched per component by model name.
3. Search results render on the client and lazily; the fetcher waits for a product card
   and scrolls the page.
4. A search page lists several cards for one model (OEM/BOX, out of stock) and may list
   a ready-made PC that merely contains the part. The best in-stock offer per component
   is kept, and titles of other product kinds are rejected.
5. Citilink prints its own vendor codes (for example `100-000000593` for a tray CPU where
   the catalogue has the boxed `100-100000593WOF`), so most matches go through brand +
   model rather than the part number.

Parser code for DNS and Ozon is written against the documented structure of their pages
and tested on fixtures, but **it has never seen a real page**: their listing fixtures are
synthetic (marked inside the files), only the "blocked" fixtures are real responses. If
access is ever arranged (see below), expect selector adjustments.

## Known limitations and gaps

- **Real prices only from Citilink**, see above.
- **Demo prices are invented.** The live Citilink run showed that real late-2026 prices
  of memory and SSDs are 2–5 times higher than the demo values (for example a 16 GB DDR4
  stick: demo ≈ 3 700 ₽, real 20 990 ₽). The demo prices are labelled, but totals that mix
  demo and real prices are not meaningful.
- **Catalogue characteristics** were compiled by a model and then checked against the
  manufacturers' pages (stage 12): motherboards, GPUs, PSUs, cases, coolers and drives one
  by one; corrected were the RX 7600 Pulse board power (185 W), "BIOS update for Ryzen 5000"
  on both B550 boards, the Meshify 2 Compact (FD-C-MES2C-01 is the solid-panel Black;
  341 mm GPU, 140 mm radiators), the NR200P cooler height with the glass panel (153 mm) and
  the Freezer 36 TDP rating (Arctic publishes none). Still not confirmed on an official page:
  the Liquid Freezer III Pro pump height (68 mm, Arctic does not publish it), the ten memory
  kits and nine of the CPUs (values agree with retailer listings and vendor data sheets, but
  were not fetched one by one). Early B650/Z790 board revisions also needed a BIOS update
  for some CPUs of the *same* generation (e.g. 7800X3D); `bios_update_for` works per
  generation and cannot express that. Ozon seller names in the seed are plausible, not
  observed.
- **Desktop installer**: not code-signed (SmartScreen warning). The icon and version
  resource of `BuildCheck.exe` are written by an `afterPack` hook (see the desktop README),
  so the build still needs no special Windows privilege. No auto-update. The
  installer itself was built and the packaged application was launched and checked
  (UI loads, API reachable, deep link `/b/{token}` works); the **installation wizard was
  not run**, to avoid installing software on the owner's machine unattended.
- **Browsers**: e2e runs on Chromium and Firefox. Edge was not run separately (same
  engine as Chromium).
- **No e-mail**: no address confirmation and no password recovery (there is no mail
  server in the stack).
- **Personal-data policy** is a template with placeholders for the operator's details;
  it must be filled in and reviewed by a lawyer before real users are admitted.
- **Rate limiting** of login/registration is in-memory per API process — fine for the
  single container here, not for several replicas.
- **Parser worker** assumes one instance (queue claiming is safe for several, start-up
  recovery of interrupted runs is not).
- **Search-per-component parsers** spend one request per catalogue component; with a
  catalogue much larger than `PARSER_MAX_PAGES_PER_RUN` (100), components that never match
  would crowd out the rest. Not a problem at 82 components; needs a "last attempted"
  timestamp before the catalogue grows.
- **GitHub**: repositories are local only (owner's choice); nothing was pushed.

## Polish

Stage 12 was added by the owner after the start. Done within it:

- reviewed real screenshots of every key screen (light and dark themes), fixed defects
  found on the way (toasts covering buttons, truncated seller and build names, stray
  focus ring, wrong redirects after deleting an account or a build);
- compatibility messages name the parts and the concrete numbers
  ("…длиной 358 мм не поместится в корпус …: допустимо до 335 мм");
- validation errors of the API are fully Russian;
- recommendations for memory and drives take the already chosen kits into account;
- parts that disappeared from the catalogue are removed from a draft automatically;
- real and demo prices are visually different (demo badge vs. collection time);
- login/registration rate limit; refusal to start in production with development secrets;
- backend code review by an independent reviewer: 13 findings, 12 fixed with regression
  tests, 1 documented above (large-catalogue starvation);
- independent review of the frontend, desktop client and infrastructure: 10 findings, all
  fixed — two tabs refreshing a rotating token no longer log each other out; tabs follow
  logout / account switch made in another tab; edits made while a save is in flight are
  kept; an outdated compatibility verdict is never shown as current (neutral "checking" /
  "could not check" states); store and journal links are rendered only for http(s) URLs;
  drafts of saved builds are no longer shared between tabs; security headers and a
  Content-Security-Policy on every response (they were missing on pages and assets);
  `backup.sh` rejects a truncated dump; the desktop window is not restored on a
  disconnected monitor; the UI timing test now measures a real verdict.

Checked only by automated tests, not by hand in a browser: the two-tab token refresh
collision, the save-while-editing race and the account switch in another tab. The
truncated-dump branch of `backup.sh` was not reproduced either (the normal path was run
on the stack).

Finished later in stage 12:

- keyboard-only walkthrough (`e2e/tests/keyboard.spec.ts`, see [Tests](#tests)). Found and
  fixed: focus fell to `<body>` after choosing a part in the picker, removing a part,
  logging in or out and after navigation; the account menu (`role="menu"`) had no arrow
  keys, did not move focus into the menu and stayed open after tabbing away; the admin tab
  list had no arrow keys / Home / End and every tab was a Tab stop. All Tab stops already
  had visible focus rings and accessible names;
- application icon for the desktop client (`build/icon.svg` → `.ico`/`.png`), written into
  the executable together with the version resource; checked on the built
  `BuildCheck.exe` and the installer (icon and version info read back from the files, the
  packaged application launched and showed the configurator);
- catalogue characteristics checked against manufacturer pages, see
  [Known limitations](#known-limitations-and-gaps) for what was corrected and what remains.

## What to do next

1. **Prices from DNS and Ozon** — the legitimate routes: Ozon Seller/partner API or an
   affiliate product feed; a price-feed agreement with DNS; or a licensed price
   aggregator. The parser interface (`BaseParser`) accepts such a source as one more
   module.
2. Replace demo prices of Citilink-covered parts by a scheduled run (already happens
   daily at 04:00 Moscow time) and consider hiding demo prices once a store has real ones.
3. Grow the catalogue: a parser mode that proposes new components for manual approval
   (with characteristics), instead of skipping unknown products.
4. E-mail confirmation and password recovery.
5. Code signing and an icon for the installer; auto-update.
6. Fill in the personal-data policy; register as a personal-data operator if required.
7. Before a public launch: `ENVIRONMENT=production` with real secrets, a real
   certificate (`docs/https-certbot.md`), off-site copies of backups, monitoring of the
   parser journal.
