# Tech stack: event and equipment manager (v1)

Checked 2026-12-28. Fixed by the owner: TypeScript, Next.js + PostgreSQL, self-hosted in Docker, one company at launch but SaaS-ready.

**How to read the evidence**
- **[ran]** Installed at these exact versions and run in a throwaway project. First on Node 22 + PostgreSQL 16, then again in review on Node 26.15 + PostgreSQL 18.7. There was no Docker daemon, so **everything about containers is untested**.
- **[docs]** Read in the official docs or package itself. The Next.js docs were read from the copy bundled in `next@16.5.3`.
- **[search]** Seen only in web search extracts. The docs sites were not reachable from this session, so confirm before relying on it.

## 1. Summary

One Next.js app, one small worker process from the same image that sends emails, one PostgreSQL database, Caddy in front. No Redis, no job-queue library, no file storage, no separate API. PostgreSQL does the hard parts: gear overlap, tenant isolation and the list of emails to send.

Push notifications, reminders and equipment photos are phase 2 in the requirements, so nothing is installed for them in v1 (section 10).

Three findings changed the obvious picks:
1. **Do not use TypeScript 7 yet.** Next.js builds with it, but `eslint-config-next` and `typescript-eslint` accept only `<6.1`, and `npm install` fails. Pin 6.0.3.
2. **Not Prisma 8 yet.** It went stable on 2026-12-22. Better Auth's own Prisma adapter accepts only 5 to 7; Prisma 8 needs Prisma's separate adapter (`@prisma/orm-better-auth` 8.0.1), which npm still describes as a release candidate.
3. **Use `@serwist/turbopack`, not `@serwist/next`.** Turbopack is the default Next 16 bundler and the first package is the one written for it.

## 2. Choices

| Concern | Choice (version) | Why | Runner-up |
|---|---|---|---|
| App framework | Next.js 16.5.3, App Router, `output: 'standalone'`, React 19.3.1 | Owner's decision. One codebase for web and PWA | React Router 7 |
| Language | TypeScript **6.0.3**, strict | Only line that build and lint tools all support [ran] | TS 7 with Biome instead of ESLint |
| Runtime | Node 26 (Active LTS, supported to 2029-04) | Longest support. The build, app, migration and worker ran on 26.15 [ran] | Node 24 (maintenance LTS to 2028-04) |
| UI | Tailwind 4.3.5 + shadcn/ui (copied-in components) | Accessible parts, no library lock-in, works on phones | Mantine |
| Calendar | FullCalendar React 7.2.0: month and list | MIT for these views; multi-day events; React 19 peer OK | react-big-calendar 1.20 |
| Time zones | `temporal-polyfill` 1.0.9 | Already a FullCalendar peer. Converts event local time + IANA zone to an instant. Fill the zone list from PostgreSQL (`pg_timezone_names`, filtered by `app.is_time_zone`), never from the browser: browsers still report old names such as `Asia/Calcutta`, which the database image may not know. To tell whether a viewer is in another zone, compare clock offsets at the event time, not names | Luxon |
| Forms and validation | react-hook-form 7.94 + `@hookform/resolvers` 7.0.36 + zod 4.6.7 | One zod schema checks both browser and server | Plain forms + `useActionState` |
| Data changes | Next.js Server Actions; a few route handlers (login, offline JSON, health) | No separate API to maintain | tRPC |
| Database | PostgreSQL **18.7** | Mature major. 19 is only at 19.0 | PostgreSQL 17 |
| ORM, migrations | Drizzle 0.45.4 + drizzle-kit 0.31.11, driver `pg` 8.23 | Typed queries that stay close to SQL; hand-written migrations are first-class (section 3) | Kysely + plain SQL migrations |
| Auth | Better Auth 1.7.32: email + password, public sign-up off | Sessions live in our PostgreSQL; works with Drizzle and Next 16 (section 4) | Own sessions (Lucia-style guide). Not Auth.js: now maintained by the Better Auth team, who point new projects to Better Auth [search] |
| Background emails | The `notifications` table is the queue; a small `worker` container polls it every few seconds | The schema already has its status, attempts and next-try columns, so a queue library would be a second queue. Two workers at once with random failures: 100 emails, none lost or sent twice [ran] | pg-boss 12, when there are many job types |
| Email | Nodemailer 11.4 over SMTP to a transactional provider; plain template functions | Provider is swappable by env vars. v1 needs 9 emails: 7 about events, plus invitation and password reset | Provider HTTP API; `react-email` 6 for templates |
| Web push | **Not in v1** (phase 2 in the requirements) | Email covers v1. `web-push` 4.0.0 with our own VAPID keys is the plan | OneSignal |
| PWA | Serwist 9.6.0 via `@serwist/turbopack` | Builds with Next 16 + Turbopack [ran] | Hand-written `sw.js` (viable: our needs are small) |
| Photos | **Not in v1** (phase 2) | Then: a Docker volume, `sharp`, and a route that checks login and company | S3-compatible bucket |
| Translation | next-intl 4.17, one `en.json`, no locale in URLs | Text stays translatable at low cost | Own small dictionary |
| Testing | Vitest 5.1.2 (unit + real PostgreSQL), Playwright 1.66 (few key flows) | Constraints and RLS can only be tested on a real database, connected as `app` (the owner skips RLS), on the same `postgres:18` image as production | Testcontainers |
| Lint | ESLint **10.17** + `eslint-config-next` | ESLint 9 reached end of life on 2026-08-06 [search]. Version 10 runs and its rules report correctly [ran], but `npm install` warns because three plugins list only up to 9 | Biome 2.6, offered by `create-next-app`; also allows TypeScript 7 |
| Reverse proxy, TLS | Caddy 2 | Gets and renews certificates by itself; a config of a few lines | Traefik; nginx + certbot |
| Backups | Nightly `pg_dump -Fc`, encrypted offsite with restic | Simple to restore. Up to 24 h of data loss in the worst case | pgBackRest for point-in-time recovery |
| CI | GitHub Actions: lint, types, tests, build image, push to GHCR | Server never builds, so it can stay small | Build on the server |
| Logging | pino 10 JSON to stdout, Docker log rotation; `/health` checked by an uptime monitor | Enough for one server. Never log a database error as it is, because it can contain names and emails: log only its code and constraint name, and run PostgreSQL with `log_error_verbosity=terse` | Sentry or GlitchTip, later |

**Use npm 11 everywhere** (developer machines, CI, image build). With this package set, npm 10 writes a lock file that its own `npm ci` then rejects, because of an optional peer of `@hookform/resolvers`. npm 11.21 installs it cleanly, with only the ESLint peer warnings [ran].

## 3. Drizzle with hand-written SQL

Tested end to end [ran]:
- `drizzle-kit generate` made the tables and the `pgPolicy` row-level security (RLS) policy.
- `drizzle-kit generate --custom` made an empty migration, filled with an exclusion constraint and grants. A later `generate` reported no changes, so it does not fight the custom SQL.
- 20 simultaneous bookings of one unit: exactly 1 succeeded, 19 failed with error `23P01`. The app turns that code into "already booked for ...". Drizzle wraps the error, so read `error.cause.code` and `error.cause.constraint`; the bulk, retire and archive rules fail with `23514` and a named constraint. Repeated 4 times.
- With the company set per transaction, company B saw none of A's rows and could not write one for A. A query with no company set returned nothing, even on reused pool connections.

```ts
export const withCompany = (companyId, userId, fn) =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('app.company_id', ${companyId}, true),
                                set_config('app.user_id', ${userId}, true)`) // true = this transaction only
    return fn(tx)
  })
```

Rules:
- **Two database roles.** `migrator` owns the tables. `app` is a plain login with no `BYPASSRLS`, a member of the schema's `eventapp_web` role; web and worker use it. If the app connects as the owner, RLS is skipped.
- **One entry point.** Business tables are read and written only through `withCompany`. RLS is the safety net, not the only check.
- **SQL first.** The schema document's SQL is the first migration, and later changes are also hand-written (`drizzle-kit generate --custom`). That SQL ran unchanged this way on PostgreSQL 18.7, apart from removing its own `BEGIN`/`COMMIT` [ran]. Drizzle table files only give typed queries.
- Do not let Drizzle write the tables of that schema. In the test, `drizzle-kit pull` could not read the `tstzrange` columns and mixed up the column order of a composite foreign key [ran]. Use its output as a starting point and correct it by hand. Never use `drizzle-kit push`.
- A transaction that changes gear or event times together with anything else starts with `select app.lock_gear()`, and is retried once on error `40P01`. Bulk limits and simultaneous booking are covered by the schema's own test script.
- Drizzle has no down-migrations. Undo with a new forward migration, and back up before each release.
- **Known upcoming cost:** Drizzle 1.0 is at rc.6 and drops the old relational query API for PostgreSQL [search]. Use the SQL-like `select().from().join()` style, not `db.query.*`, to keep that upgrade small.

Why not Prisma: besides the version conflict above, exclusion constraints and triggers would still be raw SQL. Version 8 is also days old.

## 4. Login and invitations

- Better Auth handles users, passwords, sessions and resets. **Our own tables** hold company, employee (with the role: owner, manager or employee) and invitation. An employee row with a linked login is the membership; there is no separate table.
- Not using Better Auth's organization plugin: accepting its invitations needs an already logged-in user with the matching email [docs]. Here sign-up is closed, so a new employee has no account yet, and employees must exist before they have a login.
- **Flow:** manager invites an employee record; the email holds a single-use token (only its hash is stored); the employee sets a password; the server creates the login and links it. The first owner is created by a command-line script.
- **Creating the login:** a second Better Auth instance with sign-up allowed, used only inside the accept step and never attached to a web address. Tested [ran]: public sign-up is refused, the second instance creates the login, short passwords and duplicate emails are refused, sign-in works.
- Not using the admin plugin for this: it needs five extra columns that our schema does not have, and its `createUser` accepted a 3-character password with the minimum set to 12 [ran].
- **Settings the requirements need:** `minPasswordLength: 12` (default 8), 30-day sessions (default 7), `revokeSessionsOnPasswordReset: true` (default off), and a background handler for the reset email, so that an existing account does not answer more slowly than an unknown one. Each needs a test.
- **Sign-in limit needs our own code.** Better Auth limits by IP address, not by account: guesses at one account from several addresses were not slowed [ran]. Calling `auth.api.signInEmail` from a Server Action skips the limit completely [ran]. So the login form must use the `/api/auth` address, and we add a per-account counter (10 failures in 15 minutes) in our own table, `auth.login_attempts`.
- Creating the login and linking it are two separate transactions, so the accept step must be safe to retry. `app.find_invitation` tells the cases apart: if the email's login is already linked to a person, refuse; if it exists but is not linked, it is left over from a failed attempt, so delete it and create it again.
- Login tables sit outside RLS, because the company is unknown until after login. They hold no business data.
- Role and membership are checked on the server for every request, with `app.companies_of_user(user id)`. No row means deactivated: refuse. In v1 there is at most one row. Deactivating an employee also deletes their sessions.
- **Passwords rather than emailed login links:** on iPhone a link opens outside the installed app, which keeps its own cookies [search]. A link login would not log in the app.

## 5. PWA on phones

The two push rows matter in phase 2 only.

| Fact | Source | What we do |
|---|---|---|
| iPhone push works only from iOS 16.4 and only when added to the Home Screen | [1] [2] | Show an "Add to Home Screen" guide. Email carries every important message |
| Permission must follow a tap. After "Don't Allow", iOS will not ask again | [2] [3] | Our own explanation and button first |
| There is no automatic install prompt on iOS | [1] | Written steps with pictures |
| No Background Sync on iOS | [4] | Accept/decline needs a connection. Show a clear error; do not queue it |
| Home Screen app has separate storage; iOS 17.2+ copies cookies once at install | [5] [search] | Expect some employees to log in again after installing |
| Quota is up to 60% of disk, but the system can evict data; the 7-day cleanup rule effectively spares Home Screen apps | [6] [7] | Treat offline data as a cache only |

**v1 offline scope:** the employee's upcoming events, read-only, plus an offline page. One endpoint, `/api/me/events`, returns times, location, notes, gear list, crew names and a timestamp for "Last updated", never phone numbers, emails or manager-only notes. It is cached network-first, erased at sign-out and on any 401 or 403 answer, and ignored after 14 days. It is fetched again when the signal returns, without reloading the page. The offline page reads that saved copy and shows the events. Tested in Chrome with the server stopped: any address opened the offline page with both events [ran].

Serwist settings that matter:
- Do not use its ready-made `defaultCache`, and set `cacheOnNavigation={false}` (it is on by default). Otherwise company pages are stored on the phone.
- **Add a `NetworkOnly` route for page navigations.** Serwist shows the offline page only for requests that match one of our routes. Without this route the phone showed the browser's own error page; with it, the offline page appeared [ran].
- **Fetch `/api/me/events` again when the service worker takes control** (`controllerchange`). Otherwise nothing is saved on the very first visit [ran].
- Set `reloadOnOnline={false}`. It is on by default and reloads the page when the signal returns, which would lose a half-filled form.
- Set `useNativeEsbuild: true` so that only `esbuild` is needed.
- `npm audit` shows moderate warnings with no fix yet through Serwist (`semver`) and drizzle-kit (old `esbuild`). Both are build tools here and do not process user input. Recheck at build start.

Nothing was tested on a real iPhone; do that in the first build week. In phase 2, back up the VAPID keys: if they are lost, every phone must subscribe again.

## 6. Architecture

```mermaid
flowchart LR
  B["Browser: owner, manager"] --> C
  P["PWA: employee"] --> C
  subgraph S["One server, Docker Compose"]
    C["caddy: HTTPS"] --> W["web: Next.js"]
    W --> D[("db: PostgreSQL 18")]
    K["worker: sends emails"] --> D
    M["migrate: runs once per release"] --> D
    R["backup: nightly"] --> D
  end
  K --> E["Email provider"]
  W -->|"invitation, password reset"| E
  R --> O["Offsite storage"]
```

**Email flow:** the change and its `notifications` row are saved in one transaction. The worker visits each company in turn (`app.company_ids()`, then `withCompany`), locks a due row with `FOR UPDATE SKIP LOCKED`, sends the email and marks it sent. On failure it sets the next try, and gives up after 24 hours. If the worker crashes just after sending, that one email can go out twice. Invitation and password-reset emails are sent directly by `web` and never stored in the queue, because it would then hold a usable link.

## 7. Compose services

| Service | Image | Notes |
|---|---|---|
| `caddy` | `caddy:2` | Only service with public ports (80, 443). Volume `caddy_data` keeps certificates |
| `web` | our image, `node server.js` | Role `app`. Has SMTP settings, like `worker`. Health check `/health`. Stop grace 30 s |
| `worker` | same image, `node worker.mjs` | Role `app`. Restarts by itself |
| `migrate` | same image, `node migrate.mjs` | Role `migrator`. `web` and `worker` wait for it to succeed |
| `db` | `postgres:18` (pin the minor) | No public port. Mount the volume at **`/var/lib/postgresql`**; this path changed in version 18 |
| `backup` | `postgres:18` + restic | Role `migrator`, the table owner; the `app` role cannot dump everything. Started by host cron: `docker compose run --rm backup` |

- Secrets go in an `.env` file on the server, readable by root only, never in git: database passwords, `BETTER_AUTH_SECRET`, SMTP, restic.
- **Database roles come first.** `db/init/01-roles.sh` creates `eventapp_web` (no login), `migrator` (owns the database) and `app` (member of `eventapp_web`) when the database is first created. A restore on a new server also needs them first: dumps do not contain roles, and without them the RLS policies are not restored.
- Server commands (create a company with its first owner, erase a person, change a sign-in email) run as `migrator`: `docker compose run --rm migrate node create-company.mjs`.
- Set a fixed `NEXT_SERVER_ACTIONS_ENCRYPTION_KEY` as a CI build secret from the first release. It makes it less likely that a form left open during an update fails to save. If one still does, keep what was typed and ask the person to reload.
- Every service gets log rotation (`max-size: 10m`, `max-file: 5`) and a memory limit.
- Local development runs only `db` in Docker, plus Mailpit to catch emails.
- **Backups:** keep 14 daily (as the requirements say). Alert if one is missed. Do a real restore before launch and every 3 months.

## 8. Repo layout

One package, not a monorepo.

```
compose.yaml  compose.dev.yaml  Dockerfile  Caddyfile  .env.example
db/init/01-roles.sh   creates the database roles
drizzle/              SQL migrations
messages/en.json
scripts/              migrate.ts, create-company.ts, erase-person.ts, change-login-email.ts, backup.sh, restore.sh
src/
  app/                (auth)/  (manage)/  (me)/  api/  manifest.ts  sw.ts  serwist/[path]/route.ts
  features/           inventory/  events/  staff/  notifications/   (each: queries, actions, zod schemas, UI)
  components/ui/      shadcn components
  db/                 schema/, client.ts, with-company.ts
  lib/                auth.ts, permissions.ts, mail.ts, time.ts, errors.ts
  worker/             index.ts (bundled with esbuild)
tests/                integration/ (real PostgreSQL), e2e/ (Playwright)
```

## 9. Server size

| | CPU | RAM | Disk |
|---|---|---|---|
| Minimum | 1 vCPU | 2 GB (+ 2 GB swap) | 20 GB |
| **Recommended** | 2 vCPU | 4 GB | 40 GB SSD |

- These are estimates. A near-empty app used 88 to 108 MB at rest and 147 to 222 MB after a few hundred to 1,500 requests. Its build peaked near 690 MB, which is why images are built in CI.
- A 2 vCPU / 4 GB server costs roughly EUR 6 a month at a budget host, before VAT (third-party price lists, October 2026 [8]). Check the live price.
- Also needed: a domain name, an email-sending account, offsite backup space.
- Some hosts block outgoing email ports; DigitalOcean blocks 25, 465 and 587 by default [9]. Check this before choosing.

## 10. Deliberately not used

| Not used | Reason |
|---|---|
| Redis, BullMQ, pg-boss | The `notifications` table and a small worker cover v1's only background job, emails |
| MinIO | Community edition was archived in 2026 [10]. No files are stored in v1 |
| Kubernetes, Swarm, microservices | One server, one team |
| Separate API, tRPC, GraphQL | Only one client |
| Native apps | The PWA was the owner's choice |
| One database or schema per company | `company_id` + RLS is simpler and SaaS-ready |
| FullCalendar premium resource timeline | Needs a paid or copyleft licence. A plain availability list does the job in v1 |
| WebSockets, live updates | Refresh on focus is enough |
| Offline editing | iOS has no Background Sync, and conflicts are hard |
| Social login, SSO, SMS, billing, public sign-up | Outside v1 |

**Phase 2:** push (`web-push`, VAPID keys), reminders, photos (`sharp`, a volume, added to the backup).

**Later, only when needed:** S3 bucket, point-in-time recovery, error tracking, second web instance, TypeScript 7, Drizzle 1.0.

## 11. Assumptions to confirm

- Push, reminders and equipment photos can wait for phase 2.
- Losing up to one day of data in a disaster is acceptable.
- Short downtime (under a minute) during updates is acceptable.

## 12. Sources

Package versions, peer ranges and dates: `npm view`, 2026-12-28. Node dates: https://github.com/nodejs/Release

1. https://nextjs.org/docs/app/guides/progressive-web-apps [docs]
2. https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados [search]
3. https://documentation.onesignal.com/docs/en/web-push-for-ios [search]
4. https://caniuse.com/background-sync [search]
5. https://developer.apple.com/videos/play/wwdc2023/10120/ (separate cookies). The iOS 17.2 copy comes from secondary pages only
6. https://webkit.org/blog/14403/updates-to-storage-policy/ [search]
7. https://webkit.org/blog/11338/cname-cloaking-and-web-privacy/ [search]
8. https://hostingsift.com/blog/is-hetzner-still-cheapest-vps-2026 [search]
9. https://docs.digitalocean.com/support/why-is-smtp-blocked/ [search]
10. https://pinggy.io/blog/minio_archived_self_hosted_s3_alternatives/ [search]

- Next.js [docs]: https://nextjs.org/docs/app/guides/self-hosting , https://nextjs.org/docs/app/api-reference/config/typescript , https://nextjs.org/docs/app/api-reference/config/eslint (TypeScript 7 lint conflict)
- Drizzle [search]: https://orm.drizzle.team/docs/kit-custom-migrations , https://orm.drizzle.team/docs/rls , https://orm.drizzle.team/docs/latest-releases
- Prisma 8 [search]: https://www.prisma.io/changelog/2026-12-25
- Better Auth: https://better-auth.com/docs/plugins/organization [docs], https://better-auth.com/docs/plugins/admin [docs], https://better-auth.com/blog/authjs-joins-better-auth [search]
- ESLint support dates [search]: https://eslint.org/version-support/
- Serwist: https://serwist.pages.dev/docs/next/turbo (not reachable; package source read instead)
- FullCalendar: MIT licence read in the package; https://fullcalendar.io/docs/timeZone [search]
- PostgreSQL image [docs]: https://github.com/docker-library/docs/blob/master/postgres/README.md
- Caddy [docs]: https://caddyserver.com/docs/automatic-https
- pgBackRest, archived April 2026 and revived in May [search]: https://pgbackrest.org/news.html
