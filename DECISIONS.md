# Decisions

Choices made during the autonomous implementation of BuildCheck, with the reasoning.
Entries marked **owner** were answered by the project owner before work started; the rest
were decided by the developer in the spirit of the task.

## Process and repositories

| # | Decision | Why |
|---|----------|-----|
| 1 | **owner** — Local git only, no GitHub remotes, no push. | Owner's answer. |
| 2 | **owner** — The four repositories live directly in the working folder (`BuildSense/`), which plays the role of `buildcheck/`. | Owner's answer; the folder will be renamed later. |
| 3 | **owner** — Commit messages, READMEs and docs are in English; the UI and the captions of the class diagram are in Russian. | Owner's answer + task requirement for the UI and the diagram. |
| 4 | Commits go straight to `main`, conventional prefixes (`feat:`, `fix:`, `docs:`, `chore:`), one or more commits per stage. | Single developer, no review flow; keeps history readable. |
| 5 | Tests and tooling run in containers; `npm install` is done on the host only for the frontend and the desktop client. | The Windows installer has to be built on Windows; nothing is installed globally. |

## Architecture

| # | Decision | Why |
|---|----------|-----|
| 6 | Synchronous SQLAlchemy 2 + psycopg 3, sync FastAPI endpoints. | The workload is small CRUD + CPU-bound rule checks; async would add complexity without benefit. |
| 7 | Plain `VARCHAR` + `CHECK` constraints instead of PostgreSQL enum types (roles, stores, severities, run statuses). | Adding a store or a status is a one-line migration instead of an `ALTER TYPE`. |
| 8 | Component characteristics are JSONB validated by one Pydantic model per category (`app/schemas/specs.py`, `extra="forbid"`). | Typed and validated on the way in, flexible in storage, GIN-indexed for filters. |
| 9 | Optional spec fields beyond the required minimum: `igpu`, `generation`, `max_power`, `cooler_included`, `m2_slots`, `sata_ports`, `max_mem_speed`, `bios_update_for`, `tdp_rating`, `radiator_mm`, `supported_radiators_mm`, `power_connector`, `pcie_8pin`, `has_12v_2x6`. | Needed for rules a real builder cares about (no video output, BIOS update, M.2 slots, AIO radiators, GPU power plugs). Rules skip silently when a field is missing. |
| 10 | Extra table `refresh_tokens` (jti, expiry, revoked). | Enables refresh-token rotation and logout; a stolen refresh token dies on first legitimate use. |
| 11 | Tokens are returned in the response body and sent in the `Authorization` header; no cookies. | One auth flow for the web and the Electron client (`app://` origin cannot use the site's cookies); also removes CSRF from the picture. Trade-off: tokens live in `localStorage`, so the UI ships a strict CSP and renders no user-supplied HTML. |
| 12 | The API never runs parsers. The admin "run" button inserts `parser_runs` rows with status `queued`; the `parser-worker` container polls the queue. | Keeps Chromium out of the API process, survives API restarts, and gives the journal for free. |
| 13 | Rule logic lives in code (`app/compat/rules`), rule *settings* live in `compat_rules` (enabled, severity, params). | Admin can switch rules off, change severity and tune numbers without a deployment; logic stays testable. |
| 14 | The public share token is created when a build is saved; the owner can disable or regenerate it. Reference builds get stable tokens `demo-<slug>`. | "Save and share" in one step; demo links survive re-seeding. |
| 15 | Ozon offers are filtered by `trusted_sellers` both when parsing **and** when reading (catalogue, prices). | Removing a seller in the admin panel hides its offers immediately, not after the next parser run. |

## Compatibility rules

25 rules: 16 errors and 9 warnings (see `docs/architecture.md` for the full table).

| # | Decision | Why |
|---|----------|-----|
| 16 | PSU load estimate = CPU peak power (`max_power`, i.e. PPT/PL2, or `tdp × 1.3` when unknown) + GPU board power + 75 W for everything else. | Simple, explainable, close to vendor calculators; both constants are admin-editable parameters. |
| 17 | The three PSU rules are mutually exclusive: `psu_wattage` (error, PSU below the estimate) → `psu_recommended` (warning, below the GPU vendor's recommendation) → `psu_headroom` (warning, load above 80 %). | One problem — one message; avoids a pile of overlapping warnings. |
| 18 | A build is "compatible" when it has no **errors**; warnings do not block. | Warnings describe things that work but are sub-optimal (single RAM stick, BIOS update, adapter cable). |
| 19 | Acceptance metric: share of expected *error* issues (rule code + exact set of involved parts) found on the five reference builds, with zero false errors; asserted in `tests/test_seed.py`. | Makes "≥ 95 %" measurable and part of CI. Current value: 100 % (11 of 11 expected errors, 0 false). |
| 20 | Recommendations treat the candidate as a *replacement* of the part in its category and call it compatible when it is not involved in any error. | Picking another CPU must not be judged against the CPU already in the build. |

## Prices

| # | Decision | Why |
|---|----------|-----|
| 21 | "Minimum price" always means the cheapest **in-stock** offer; out-of-stock offers are shown but never win. | A price nobody can buy at is not a price. |
| 22 | A store total is shown for the parts it has, with `complete=false` and the number of missing parts; the minimum build cost mixes stores per part; delivery is not included. | Honest comparison without hiding incomplete stores. |
| 23 | Seed prices are flagged `is_demo` on every offer and are never shown to users (catalogue, price table, picker, totals, filters); a real parser run or price import clears the flag for the offers it updates. The seed loader never overwrites a non-demo price. The admin status API still reports the number of demo offers (not shown in the UI). | Invented prices must not reach users at all; a part without a real price shows "нет предложений". |

## Parsers — deviations from the task text, on the owner's instruction

| # | Decision | Why |
|---|----------|-----|
| 24 | **owner** — No self-identifying bot `User-Agent`. Pages are opened in real headless Chromium, which keeps **its own** User-Agent; plain HTTP requests (robots.txt) send an ordinary browser string. `PARSER_USER_AGENT` overrides both. | The owner asked for it after being told that a bot User-Agent is refused by the stores. Overriding the browser's User-Agent with a string that contradicts the real engine version turned out to be counter-productive: Citilink then served degraded pages without products, so the browser is left as it is. |
| 25 | **owner** — robots.txt handling is a setting, `PARSER_RESPECT_ROBOTS`. The code default and `.env.example` keep it **on**, as the task requires; the owner's local `.env` turns it off. | The owner asked to ignore robots.txt for their own runs; the shipped default stays compliant. |
| 26 | **owner** - CAPTCHA solving or bypassing, stealth/fingerprint patches, proxy rotation, and the use of borrowed accounts. A blocked store is recorded as a failed run and retains its last saved prices. This is to be carried out using Obscura. |
| 27 | Citilink and Ozon are queried per catalogue component (search by model / part number), stalest price first; DNS walks category listings. | Walking category pages matched 3 of 82 components in the first live run; targeted search is precise and needs one request per component. |
| 28 | Products that are not in the catalogue are skipped, not created. | A component without verified characteristics would break compatibility checks. |
| 29 | DNS and Ozon fixtures are synthetic (clearly marked in the files); Citilink's is a real page reduced to the product grid; the "blocked" fixtures are real responses. | DNS and Ozon answer 401/403 to automated clients, so real listing pages could not be saved. |

| 29a | **Price import from files** (CSV or YML) in the admin panel and on the command line (`python -m parsers.feed`). Rows go through the same normalizer and the same Ozon rules as parser results; every unusable row is listed in the journal with its row number. | DNS (Qrator) and Ozon refuse every automated client, and neither offers a public price API (Ozon Seller API covers only the seller's own goods). A file received from the store, a licensed data provider, or typed by hand is the legitimate way to get their real prices into the system. |
| 29b | Not done for DNS/Ozon: private/mobile APIs, the paid "DNS price" services found on the web (they obtain the data by scraping past the same protection), headful or stealth browsers. | Each of these is a way around the stores' access control. The DNS `sitemap.xml` is open but contains only product links, no prices. |
| 29c | Parsers honour HTTP 429: pause for `Retry-After` (default 30 s), double the interval for that site (up to 30 s), retry the page once. A search page with no products at all is retried once at the end of the run. | Citilink throttles with 429 and then serves search pages without products; treating those as "not sold" lost a fifth of the matches. Slowing down is what the site asks for. |
| 29d | Matching: a catalogue CPU marked "BOX" never takes the price of an "OEM" listing and vice versa; two-word models (DeepCool PF450) match when the title names the product kind; "80 PLUS" is not read as the "Plus" model variant; search queries leave out packaging words and bracketed years. | Found by a per-component diagnostic run: BOX parts had been given cheaper tray prices, and no PSU could ever match. |

## Frontend and desktop

| # | Decision | Why |
|---|----------|-----|
| 30 | Guests can configure, check and see prices; an account is needed only to save. The draft lives in `localStorage`. | Lowest barrier to the main feature. |
| 31 | `BrowserRouter` with absolute asset paths; the desktop client serves the same build from the custom origin `app://buildcheck/` with an SPA fallback. | Public links must be exactly `/b/{token}`; one build for both hosts. |
| 32 | The desktop client accepts a self-signed certificate only for `localhost` and only when it is the configured API. | Development convenience without weakening TLS for real servers. |
| 33 | No auto-update and no code signing for the installer. | Out of scope for a prototype; documented in the desktop README. |
| 34 | No product images anywhere; category icons instead. | The task forbids copying images. |

## Infrastructure

| # | Decision | Why |
|---|----------|-----|
| 35 | `docker-compose.yml` has development defaults for every variable, so `docker compose up --build` works with no `.env`. | Definition of Done; the README and the compose header warn to change secrets before deploying. |
| 36 | The nginx image is built from the frontend repository (static files inside); `nginx.conf` and certificates are mounted from this repository. A script in `docker-entrypoint.d` creates a self-signed certificate on first start if none exists. | HTTPS out of the box in development; real certificates dropped into the volume are kept. |
| 37 | Backend tests use their own compose file with a throwaway PostgreSQL on tmpfs. | Tests need JSONB and real constraints; they never touch the development database. |
