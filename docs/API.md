# REST API

Base path: `/api`. JSON in, JSON out. The machine-readable contract is
[`openapi.json`](openapi.json) (exported from the backend; the frontend generates its
TypeScript types from it). Interactive documentation of a running server:
`https://<host>/api/docs`.

Regenerate the contract after changing the API:

```bash
cd buildcheck-backend
docker run --rm -v "$PWD":/srv -w /srv --entrypoint python buildcheck-backend:latest \
  -m scripts.export_openapi > ../buildcheck-infra/docs/openapi.json
cd ../buildcheck-frontend && npm run gen:api
```

## Conventions

- **Authentication**: `Authorization: Bearer <access_token>`. Access tokens live 15
  minutes; exchange the refresh token for a new pair at `POST /api/auth/refresh`. The
  refresh token rotates: the old one stops working once used.
- **Errors**: `{"detail": "<message in Russian>"}` with a meaningful status —
  `401` not authenticated, `403` not an administrator, `404` not found (also for other
  users' builds), `409` conflict, `422` invalid data (validation errors also carry an
  `errors` array with field locations).
- **Identifiers**: categories `cpu, motherboard, ram, gpu, psu, case, cooler, storage`;
  stores `dns, citilink, ozon`.
- **Items**: a build is sent as `{"items": [{"component_id": 12, "qty": 1}, ...]}`
  (`qty` 1–8, duplicates are merged, up to 30 lines).

## Endpoints

### Health

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/health` | – | `{"status": "ok", "database": "ok"}`; `503` when the database is down |

### Accounts

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/api/auth/register` | – | `{email, password (≥ 8), consent: true}` → tokens + user. `consent` is the agreement with the personal-data policy and must be `true` |
| POST | `/api/auth/login` | – | `{email, password}` → tokens + user |
| POST | `/api/auth/refresh` | – | `{refresh_token}` → new tokens + user |
| POST | `/api/auth/logout` | – | `{refresh_token}` → `204`; revokes the refresh token |
| GET | `/api/users/me` | user | current user |
| POST | `/api/users/me/delete` | user | `{password}` → `204`; deletes the account with all builds and public links |

Token response:

```json
{
  "access_token": "…", "refresh_token": "…", "token_type": "bearer", "expires_in": 900,
  "user": {"id": 7, "email": "user@example.com", "role": "user", "created_at": "2026-11-27T01:02:03Z"}
}
```

### Catalogue

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/categories` | – | categories with component counts |
| GET | `/api/components` | – | search with filters, sorting and pagination |
| GET | `/api/components/facets` | – | values available for filters (brands, price range, characteristic values) for `?category=` |
| GET | `/api/components/{id}` | – | one component with all offers |

`GET /api/components` query parameters:

| Parameter | Example | Meaning |
|---|---|---|
| `category` | `cpu` | one category |
| `q` | `ryzen 7800` | every word must occur in brand, model or part number |
| `brand` (repeatable) | `brand=AMD&brand=Intel` | any of the brands |
| `price_min`, `price_max` | `20000` | range of the minimum in-stock price |
| `in_stock` | `true` | only parts some store has in stock |
| `spec` (repeatable) | `spec=socket:AM5&spec=mem_type:DDR5` | characteristic filter `key:value`; same key = OR, different keys = AND; list-valued characteristics match by containment |
| `sort` | `price_asc` \| `price_desc` \| `name` | parts without a price go last |
| `page`, `page_size` | `1`, `24` (max 100) | pagination |

Component:

```json
{
  "id": 3, "category": "cpu", "brand": "AMD", "model": "Ryzen 7 7800X3D",
  "title": "AMD Ryzen 7 7800X3D", "mpn": "100-100000910WOF", "is_demo": true,
  "specs": {"socket": "AM5", "tdp": 120, "mem_type": ["DDR5"], "igpu": true},
  "offers": [
    {"store": "dns", "price": 38999.0, "in_stock": true, "url": "https://…",
     "seller": null, "is_demo": true, "updated_at": "2026-11-27T01:00:00Z"}
  ],
  "min_price": 38250.0, "min_price_store": "ozon"
}
```

`is_demo` on an offer marks a seed price that no real parser run has confirmed.

### Configurator (no account needed)

| Method | Path | Description |
|---|---|---|
| POST | `/api/compat/check` | compatibility report for a set of parts |
| POST | `/api/pricing/calculate` | price table by store and totals |
| POST | `/api/configurator/evaluate` | both of the above plus the component cards, in one call — what the UI requests after every change |
| POST | `/api/recommendations` | parts of one category for the current build: compatible first, cheapest first |

Compatibility report:

```json
{
  "compatible": false, "errors_count": 1, "warnings_count": 0,
  "issues": [
    {"code": "cpu_mb_socket", "severity": "error",
     "message": "Процессор AMD Ryzen 7 7800X3D рассчитан на сокет AM5, а на плате … сокет AM4.",
     "component_ids": [3, 18]}
  ],
  "component_status": {"3": "error", "18": "error"}
}
```

`component_status` gives the worst severity per component — the parts to mark in the UI.
Rule codes are listed in [`architecture.md`](architecture.md).

Pricing:

```json
{
  "lines": [{"component_id": 3, "category": "cpu", "title": "…", "qty": 1,
             "offers": [ … ], "best_offer": { … }, "line_min_total": 38250.0}],
  "stores": [{"store": "dns", "total": 152300.0, "available_count": 7, "missing_count": 1, "complete": false}],
  "min_total": 148900.0, "min_total_complete": true,
  "unavailable_component_ids": [], "best_single_store": "citilink", "has_demo_prices": true
}
```

- `stores[].total` sums the parts that store has in stock; `complete` tells whether it
  has all of them.
- `min_total` takes the cheapest in-stock offer of every part across stores;
  `min_total_complete` is `false` when some part is not in stock anywhere.

Recommendations request: `{category, items, q?, brands?, only_compatible?, in_stock_only?, limit, offset}`.
Response: `{items: [{component, compatible, reasons[]}], total, compatible_total}`. The
candidate is evaluated as a replacement of whatever the build has in that category.

### Builds

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/builds` | user | the user's builds with status and minimum cost |
| POST | `/api/builds` | user | `{name, items}` → `201` + full build; a public link token is created |
| GET | `/api/builds/{id}` | user | build with items, compatibility report and prices |
| PUT | `/api/builds/{id}` | user | `{name?, items?}` — rename and/or replace the whole item list |
| DELETE | `/api/builds/{id}` | user | `204` |
| PUT | `/api/builds/{id}/items/{component_id}` | user | `{qty}` — add a part or change its quantity |
| DELETE | `/api/builds/{id}/items/{component_id}` | user | remove a part |
| POST | `/api/builds/{id}/items/{component_id}/replace` | user | `{new_component_id}` — swap a part, keeping the quantity |
| POST | `/api/builds/{id}/share` | user | enable the public link; `?regenerate=true` issues a new token |
| DELETE | `/api/builds/{id}/share` | user | disable the public link |
| GET | `/api/shared/{share_token}` | – | public read-only build (name, items, compatibility, prices) |

The public page of a build in the web UI is `/b/{share_token}`.

### Administration (role `admin`)

| Method | Path | Description |
|---|---|---|
| GET | `/api/admin/parsers/status` | per store: number of offers, demo offers, last real price update, last and active run |
| POST | `/api/admin/parsers/run` | `{store: "dns" \| "citilink" \| "ozon" \| null}` → `202` + queued runs (`null` = all stores); `409` when an update is already queued or running |
| GET | `/api/admin/parsers/runs` | run journal; filters `store`, `status`; pagination |
| GET | `/api/admin/parsers/runs/{id}` | one run with its errors (message, URL, time) |
| POST | `/api/admin/catalog/import` | `202` → queued run (`store: "dns"`, `trigger: "catalog"`): new components from DNS into the catalogue; result in the run journal; `409` while a DNS run is queued or running |
| POST | `/api/admin/prices/import` | multipart `store` + `file` (CSV or YML, ≤ 10 MB) → the import run with its problems (`trigger: "import"`); `413` for a larger file |
| GET | `/api/admin/rules` | compatibility rules with current and default settings |
| PATCH | `/api/admin/rules/{code}` | `{enabled?, severity?, params?}`; only parameters the rule declares are accepted |
| GET | `/api/admin/trusted-sellers` | trusted Ozon sellers |
| POST | `/api/admin/trusted-sellers` | `{name}` → `201` |
| DELETE | `/api/admin/trusted-sellers/{id}` | `204` |

Run statuses: `queued` → `running` → `success` (no errors) / `partial` (some offers
saved, some errors) / `failed` (nothing saved: blocked, network down, layout changed).

## Example session

```bash
API=https://localhost/api

# register
TOKEN=$(curl -sk $API/auth/register -H 'Content-Type: application/json' \
  -d '{"email":"me@example.com","password":"secret-password","consent":true}' | jq -r .access_token)

# find an AM5 processor and a board
CPU=$(curl -sk "$API/components?category=cpu&spec=socket:AM5&sort=price_asc" | jq '.items[0].id')
MB=$(curl -sk "$API/components?category=motherboard&spec=socket:AM5" | jq '.items[0].id')

# check and price the pair
curl -sk $API/configurator/evaluate -H 'Content-Type: application/json' \
  -d "{\"items\":[{\"component_id\":$CPU},{\"component_id\":$MB}]}" | jq '.compat.compatible, .pricing.min_total'

# save and get the public link
curl -sk $API/builds -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d "{\"name\":\"Моя сборка\",\"items\":[{\"component_id\":$CPU},{\"component_id\":$MB}]}" | jq -r '"/b/" + .share_token'
```
