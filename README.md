# buildcheck-infra

Infrastructure of **BuildCheck**: Docker Compose stack, nginx, backups, end-to-end tests
and project-wide documentation.

## Layout

All four repositories must be cloned side by side:

```
buildcheck/
  buildcheck-backend/
  buildcheck-frontend/
  buildcheck-desktop/
  buildcheck-infra/      <- you are here
```

## Run

```bash
cd buildcheck-infra
docker compose up --build
```

Then open <https://localhost> (the development certificate is self-signed, so the
browser shows a warning once).

No `.env` file is needed for local development; copy `.env.example` to `.env` to
override the defaults. **Change every secret before deploying.**
