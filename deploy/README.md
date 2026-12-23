# Homelab deployment

Production: https://sexualsync.evsoft.dev, SSH: `ssh homelab` (`root@159.195.33.231`).
The fork runs in `/opt/sexualsync` using `compose.yml`. Existing nginx terminates HTTPS with the Cloudflare Origin certificate, and Cloudflare proxies the DNS record. Port 8788 is bound only to loopback.

## Configuration and data

- `/opt/sexualsync/.env.selfhost`: Google/Resend/VAPID credentials, public origin, open signup and OpenAI configuration. Mode 0600; never commit or include in a Docker build.
- `/opt/sexualsync/.env.deploy`: selected immutable image and host port.
- Docker volume `sexualsync_fork_data`: new filesystem database (`kv/`), uploads (`media/`) and persistent `session-secret`. Keep the secret with backups; losing it makes encrypted data unreadable.
- The previous upstream container `sexualsync-selfhost`, volume `sexualsync_sexualsync-data` and `docker-compose.upstream.yml.backup` are retained for rollback. Their data is not imported.

No Ollama runs in this deployment. No dependency upgrades are part of this migration.

## Finish OpenAI setup

Edit the server configuration with `ssh -t homelab 'nano /opt/sexualsync/.env.selfhost'` and set `OPENAI_API_KEY` there. Do not put the key in Git, chat or command arguments. The existing OpenAI adapter supplies the default model (`gpt-5.4-mini`) and endpoint. Only the relationship prompt pool is enabled; missing credentials leave the existing curated prompts available.

Apply environment changes (a plain restart does not reload Compose env files):

```sh
ssh homelab 'cd /opt/sexualsync && docker compose --env-file .env.deploy -f compose.yml up -d --force-recreate sexualsync'
```

Google OAuth client settings must include the origin `https://sexualsync.evsoft.dev` and redirect URI `https://sexualsync.evsoft.dev/api/auth/google/callback`. Existing localhost entries may remain for local development.

## CI and deployment

`self-host` verifies root/web/self-host tests, lint, translation coverage, production build, HTTP/WebSocket smoke checks, and Docker health. A successful main run triggers `docker image`: it builds amd64/arm64 images, publishes an immutable `sha-<full commit>` tag, checks the published image, then promotes `main` and `latest` and deploys the same commit to homelab.

GitHub repository secrets: `DEPLOY_SSH_KEY`, `DEPLOY_KNOWN_HOSTS`. Repository variable: `DEPLOY_ENABLED=true`. Set it to `false` to pause automatic deployment.

The dedicated SSH key uses a root-owned forced command accepting only `deploy sha-<40 hex characters>`. It cannot open a shell, forward ports or upload files. The workflow sends its short-lived GHCR read token over encrypted stdin; the server removes temporary registry credentials after the update. Application credentials remain on the server.

`dispatch.sh` runs automatic updates with `--current-main`: the updater queries the public GitHub main reference under its deployment lock, checks again after pulling, and skips superseded commits. A failed reference lookup refuses the automatic update. Direct operator invocation without this flag still permits a deliberate pinned rollback.

`update.sh` pulls the exact image before changing the service, serializes deployments, waits for Docker health and restores the previous fork image if startup fails. It never replaces the data volume. An image rollback does not restore data; take a consistent volume backup before any future database migration.

To roll back manually to a previously pulled image:

```sh
ssh homelab '/opt/sexualsync/update.sh ghcr.io/everysoftware/sexualsync:sha-<previous-full-commit>'
```

For a private GHCR package, manual invocation of `update.sh` requires registry login, even if the image is cached, because the script always pulls first; CI supplies temporary credentials automatically. To update deployment scripts/Compose/nginx themselves, upload reviewed files separately: CI updates only the application image.

## Checks

```sh
curl --fail https://sexualsync.evsoft.dev/api/health
curl --fail 'https://sexualsync.evsoft.dev/api/health?probe=1'
ssh homelab 'cd /opt/sexualsync && docker compose --env-file .env.deploy -f compose.yml ps'
```

## Restore the retained upstream application

This switches back to the old application and old data, keeping the new volume intact:

```sh
ssh homelab 'cd /opt/sexualsync && docker compose --env-file .env.deploy -f compose.yml stop sexualsync && docker start sexualsync-selfhost'
```

The nginx domain will then point to the old instance on port 8788. Restore the fork with `docker stop sexualsync-selfhost` followed by the fork Compose `up -d` command.

## Ordinary GIF search, email language and feedback

The single inline GIF picker offers the existing provider and ordinary GIPHY search. GIPHY defaults to rating G, with a device-local selector for G/PG/PG-13/R/all ratings. Set `GIPHY_PUBLIC_API_KEY` in server `.env.selfhost`, then recreate the Compose service. This is intentionally a public browser API key; never put an unrelated secret in this variable. No provider request happens until the user opens ordinary search and enters a query. Existing GIF search remains separate. Beta GIPHY quotas apply.

Email templates default to English. Set `EMAIL_LOCALE=ru` for Russian. The application does not send feedback to upstream: records stay in the encrypted filesystem store and are visible in `/admin` to the account specified by `SEXUALSYNC_ADMIN_EMAIL`. Configure that variable deliberately for the intended administrator. Feedback is limited to 200 records per workspace and pruned after 180 days on new submissions; it is not automatically emailed.

Admin dashboard access requires a verified Google/email-code session; local password sessions alone cannot grant admin rights, because local registration does not verify email ownership.

## Native PostgreSQL on homelab

`SELFHOST_STORE_BACKEND=postgres` selects the native PostgreSQL raw STORE, `DATABASE_URL` selects the dedicated database and `DATA_BACKEND=kv` retains the application encryption adapter. Every key/value/TTL is preserved byte for byte. Media and the persistent session-secret file remain in `sexualsync_fork_data`; APP_SESSION_SECRET is also explicitly retained in the private env file. PostgreSQL transactions/advisory locks serialize mutations across processes. Native realtime remains a single-process service.

Private external Docker network `sexualsync-db` connects this application only to platform PostgreSQL. `/opt/platform/compose.yaml` also declares that network for PostgreSQL so a future platform recreation retains connectivity.

Migration commands: `node selfhost/scripts/postgres-store.mjs init`, `inspect-fs --from-dir /source/kv`, `import --from-dir /source/kv --dry-run`, `import --from-dir /source/kv`, `verify --from-dir /source/kv`. Stop writers first. Import is transactional, rejects conflicting/extra records and compares full SHA-256/count including expired data; the old files are retained for rollback. Never restart an old filesystem deployment after accepting PostgreSQL writes without a reverse migration of current DB state.

Server `backup.sh` creates a consistent PostgreSQL custom dump plus data volume/media/session-secret and private env files under `/var/backups/sexualsync`, permissions 0700/0600. It briefly stops the app to align database and media snapshots and restarts it even on failure. No automatic backup deletion or off-host transfer is configured. These backups do not protect against loss of the server itself.
