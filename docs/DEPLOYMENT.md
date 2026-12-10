# Deployment

## Docker Compose (one machine)

Needs Docker with Compose v2 (Docker Desktop on Windows/macOS).

```bash
cp .env.example .env          # Windows PowerShell: Copy-Item .env.example .env
# edit .env: set PREDICTLY_SECRET_KEY and POSTGRES_PASSWORD
docker compose up --build -d
docker compose exec api python -m scripts.smoke_test   # end-to-end check, ~1 minute
```

| Service | Image | Port | Data |
|---|---|---|---|
| `db` | `postgres:16-alpine` | internal | volume `pgdata` |
| `api` | `backend/Dockerfile` (Python 3.12, non-root) | `API_PORT` (8000) | volume `artifacts` at `/data` (trained models) |
| `web` | `mobile/Dockerfile` (Expo web export on nginx) | `WEB_PORT` (8080) | none |

- The API refuses to start in production without `PREDICTLY_SECRET_KEY`.
- The web app's API address is fixed at build time (`PUBLIC_API_URL`). Rebuild `web` after changing it.
- Set `PREDICTLY_PUBLIC_WEB_URL` to the web app's public address. The customer feedback link and its QR code
  (`/f/<code>`) are built from it, so it must open on customers' phones. Make a new QR card after changing it.
- Set `PREDICTLY_CORS_ORIGINS` to the web app's origin, e.g. `["https://app.example.com"]`. Native apps are not
  subject to CORS.
- Keep **one API worker** (the image does). Training runs inside the API process; a restart marks unfinished jobs
  failed, and users retrain from the app.

### Published images (CD)

After every push to `master` whose checks all pass, GitHub Actions publishes both images to the GitHub Container
Registry: `ghcr.io/zahid-uitm/predictly-api` and `ghcr.io/zahid-uitm/predictly-web`, each tagged `latest` and
`sha-<commit>`. A server then needs only `docker-compose.yml` and `.env`, no source code or build:

```bash
echo <token> | docker login ghcr.io -u zahid-uitm --password-stdin   # once; a token with read:packages
docker compose pull
docker compose up -d
```

- The repository is private, so the images are too: create a personal access token (classic) with only
  `read:packages` for the server.
- Pin a version with `PREDICTLY_TAG=sha-abc1234` in `.env`; leave it unset for `latest`. To roll back, set it to an
  older commit and run the two commands again.
- The published web image calls the API at the repository variable `PUBLIC_API_URL` (Settings > Secrets and
  variables > Actions > Variables), or `http://localhost:8000` if it is not set.
- `docker compose up --build` still builds locally from the source, as before.

### Backups

Back up both volumes: the database (`docker compose exec db pg_dump -U predictly predictly > backup.sql`) and the
`artifacts` volume. If the artifacts are lost, the data is still in the database; retraining rebuilds the models.

## Hosted

Any container host works with a managed PostgreSQL (e.g. Supabase):

1. Build and run `backend/Dockerfile`. Set `PREDICTLY_DATABASE_URL` (a `postgres://` or `postgresql://` URL is
   accepted as given by the provider), `PREDICTLY_SECRET_KEY`, and `PREDICTLY_CORS_ORIGINS`.
2. Mount a **persistent disk at `/data`**. Without it, models vanish on every redeploy and each business must retrain.
3. Put the API behind HTTPS (most hosts do this for you). Release builds of the Android app block plain HTTP.
4. Point the web build at the API: `docker build --build-arg EXPO_PUBLIC_API_URL=https://api.example.com mobile`.

## Mobile app builds

Phone apps are built with EAS rather than Docker. Set the API address for the build, for example in `eas.json`:

```json
{ "build": { "production": { "env": { "EXPO_PUBLIC_API_URL": "https://api.example.com" } } } }
```

then `npx eas-cli@latest build --platform android --profile production`. During development the app finds the
API by itself (see the README).

## Checking a deployment

`python -m scripts.smoke_test <api-url>` registers a throwaway account, loads the synthetic demo data, waits for
training and checks analytics, 7- and 30-day forecasts, nested ranges, explanations, drivers and evaluation. It needs
only the Python standard library. The throwaway account stays in the database (it only holds synthetic data).
