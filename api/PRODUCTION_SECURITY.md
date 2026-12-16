# Production security setup

The app defaults to production mode. For a local demo, copy `.env.example` to
`.env` and keep `APP_ENV=development`. Before deploying, set
`APP_ENV=production` in `api/.env` and replace both demo secrets:

- `ADMIN_PASSWORD`: use a unique password with at least 12 characters.
- `SECRET_KEY`: use a unique random value with at least 32 characters.

The API refuses to start in production if either value is missing, too short,
or one of the known demo values. In production, startup creates the configured
admin account only; it does not create the demo customer, sample products, or
synthetic order history. Add real products and inventory through the admin UI.

Do not promote a development database directly to production: it can already
contain demo accounts and sample orders. Start with a clean production database
and create real admin credentials before accepting customer traffic.

For PowerShell, generate a random signing key with:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

Keep `api/.env` private and out of source control. Do not reuse the signing key
or admin password from a development environment.

## SQLite backups

Create a consistent online backup with:

```powershell
cd api
.\.venv\Scripts\python.exe -m app.backup_sqlite
```

The script verifies the SQLite backup and stores timestamped files under
`api/backups/`, which is excluded from Git. Copy backups to a separate, access
controlled device or storage location on a regular schedule. Test restoring a
copy before relying on the backup.

The API now records applied schema revisions in `schema_migrations` and applies
missing columns through numbered migrations. Back up the database before
deploying a schema change and validate the migration on a copy first. SQLite is
the only database currently covered by the application queries and tests. Do
not run multiple API instances against it. PostgreSQL support requires a driver,
dialect-compatible reporting queries, migrations, and integration tests before
it is suitable for deployment.
