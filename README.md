# Vecsys Exam

An online exam platform. Admins build exams and manage participants. Participants sit timed exams from the browser, and their answers are saved as they go.

Built by [labovektor](https://github.com/labovektor). The user interface is in Indonesian.

## Features

**Admin dashboard**

- Sign in with email and password through Supabase Auth, with forgot and reset password flows.
- Create, edit, and activate or deactivate exams. Each exam has a passcode, a start and end window, and a per-participant duration.
- Organise an exam into sections. Each section is one of three types:
  - multiple choice
  - short answer
  - file answer
- Set scoring per section: points for a correct answer, points deducted for a wrong one, and a pass point.
- Write questions with a rich-text editor (Tiptap) that supports math (KaTeX) and images.
- Add participants one by one or in bulk from a CSV or XLSX file.
- Review each participant's answers, and export results to XLSX.

**Participant exam**

- Log in with an email and the exam passcode. No account is needed.
- A countdown timer limits the session to the exam duration or the exam end time, whichever comes first.
- Answers autosave with debouncing. Participants can navigate between questions and upload files for file-answer questions.
- Participants can rejoin an in-progress session. Finishing the exam locks it.
- Participant activity (login, start, rejoin, answer changes, leaving the tab, finish) is written to a per-exam CSV log.

**Platform**

- Redis-backed rate limiting on public, admin, and exam endpoints.
- JWT-based participant sessions, stored in an httpOnly cookie and checked against the database.

## Tech stack

| Area       | Technology                                                            |
| ---------- | --------------------------------------------------------------------- |
| Framework  | Next.js 16 (App Router), React 19, TypeScript                         |
| API        | tRPC 11, TanStack Query, superjson                                    |
| Database   | PostgreSQL 16+ with Prisma 7 (`@prisma/adapter-pg`)                   |
| Auth and storage | Supabase (admin auth, file storage)                             |
| Cache and rate limits | Redis (`ioredis`, `rate-limiter-flexible`)                 |
| UI         | Tailwind CSS 4, shadcn/ui (Radix), Tiptap, KaTeX, TanStack Table      |
| Forms      | react-hook-form, zod                                                  |
| Tooling    | ESLint, Prettier (with the Tailwind plugin), Docker                   |

## Project structure

```
prisma/                 Schema and migrations (client is generated into prisma/generated)
public/                 Static assets
src/
  app/                  Routes
    dash-lgn-pg/        Admin login
    dashboard/          Admin dashboard (exams, questions, participants, profile)
    x-lgn/              Participant login
    exam/               Exam-taking page
    api/                tRPC handler, config, ping
  components/           Shared components (ui/ holds the shadcn components)
  features/             One folder per domain: components, forms, schema.ts
    admin-auth/
    exam-management/
    exam/
    participant-auth/
    participant-management/
    question/
  server/
    api/routers/        tRPC routers, registered in root.ts
    api/trpc.ts         Context, middleware, and procedures
    db.ts               Prisma client
  lib/                  JWT, Redis, rate limiter, activity logger, Supabase clients, XLSX
  proxy.ts              Next.js proxy (middleware) that refreshes the Supabase session
```

### How requests are authorised

| Procedure            | Who it is for | Check                                                            |
| -------------------- | ------------- | ---------------------------------------------------------------- |
| `publicProcedure`    | Anyone        | Rate limit by IP                                                 |
| `protectedProcedure` | Admins        | Supabase user, plus rate limit by user                           |
| `examProcedure`      | Participants  | `xt_val` JWT cookie matching a live `ParticipantSession`, plus rate limit |

## Getting started

### Prerequisites

- Node.js 22 and npm 10
- Docker (for local PostgreSQL and Redis)
- A [Supabase](https://supabase.com) project, used for admin auth and file storage

### 1. Install dependencies

```bash
npm install
```

`postinstall` runs `prisma generate`.

### 2. Start PostgreSQL and Redis

The Makefile has helpers for local containers:

```bash
make postgres
make redis
make createdb
make createextension
```

These create a Postgres 17 container (user `root`, password `letme1n`, port 5432) and a Redis 7.4 container (port 6379). They are for local development only.

### 3. Configure the environment

```bash
cp .env.example .env
```

| Variable                    | Description                                              |
| --------------------------- | -------------------------------------------------------- |
| `DATABASE_URL`              | PostgreSQL connection string                             |
| `DIRECT_URL`                | Direct (non-pooled) PostgreSQL connection string         |
| `SUPABASE_URL`              | Supabase project URL                                     |
| `SUPABASE_PUBLISHABLE_KEY`  | Supabase publishable (anon) key                          |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service role key. Server only, keep it secret.  |
| `JWT_SECRET`                | Secret used to sign participant session tokens           |
| `REDIS_HOST`                | Redis host                                               |
| `REDIS_PORT`                | Redis port                                               |
| `REDIS_DB`                  | Redis database index                                     |

Use a long random value for `JWT_SECRET`, for example `openssl rand -base64 48`.

### 4. Set up Supabase

- Enable email and password auth and create at least one admin user.
- Create the storage buckets used by the app: `question`, `question.attribute`, and `answer`.

### 5. Apply database migrations

```bash
npm run db:migrate    # prisma migrate deploy
```

When changing the schema during development, use `npm run db:generate` (`prisma migrate dev`) to create a new migration.

### 6. Run the app

```bash
npm run dev
```

The app runs at http://localhost:3000.

| Route        | What it is                                       |
| ------------ | ------------------------------------------------ |
| `/`          | Landing page                                     |
| `/dash-lgn-pg` | Admin login                                    |
| `/dashboard` | Admin dashboard (requires login)                 |
| `/x-lgn`     | Participant login                                |

## Scripts

| Command                | Description                              |
| ---------------------- | ---------------------------------------- |
| `npm run dev`          | Start the dev server (Turbopack)         |
| `npm run build`        | Production build                         |
| `npm run start`        | Serve the production build               |
| `npm run typecheck`    | Type-check with `tsc --noEmit`           |
| `npm run lint`         | Run ESLint                               |
| `npm run format:check` | Check formatting with Prettier           |
| `npm run check`        | Format with Prettier and fix lint issues |
| `npm run db:migrate`   | Apply migrations (`prisma migrate deploy`) |
| `npm run db:generate`  | Create a migration (`prisma migrate dev`) |
| `npm run db:push`      | Push the schema without a migration      |
| `npm run db:studio`    | Open Prisma Studio                       |
| `npm run db:reset`     | Reset the database                       |

## Deployment

Every push to `main` triggers a GitHub Actions workflow that builds the Docker image and pushes it to GitHub Container Registry (see [production-ci.yml](.github/workflows/production-ci.yml)).

The [Dockerfile](Dockerfile) is a multi-stage build that uses Next.js `standalone` output and runs on Node 22 Alpine.

[docker-compose.yml](docker-compose.yml) runs the app, PostgreSQL, and Redis together:

```bash
cp .env.example .env     # then fill it in, using hostnames `db` and `redis` for the services
docker compose up -d
```

- The app is published on port **4000** and listens on 3000 inside the container.
- `./logs` is mounted to `/app/logs`, where the per-exam activity logs (`<examId>.csv`) are written. Keep this volume so logs survive restarts.
- Migrations are not run automatically on start. Apply them against the production database with `npm run db:migrate`, using that database's `DATABASE_URL`.
- Change the example Postgres password in `docker-compose.yml` before using it for anything real.

## Data model

```
Exam ─┬─ Section ── Question ─┬─ MultipleChoiceOption
      │                       └─ QuestionAttr (file and template file)
      └─ Participant ─┬─ ParticipantSession
                      └─ ParticipantAnswer (one per participant and question)
```

- A participant is unique per `(email, examId)`.
- `Participant.lockedAt` is set when the participant finishes the exam.
- Deleting an exam cascades to its sections, questions, participants, sessions, and answers.

The full schema is in [prisma/schema.prisma](prisma/schema.prisma).

## Contributing

- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org) (`feat:`, `fix:`, `chore:`).
- Run `npm run typecheck` and `npm run check` before opening a pull request.
- Put new domain code under `src/features/<domain>/` and add its tRPC router under `src/server/api/routers/`, then register it in `root.ts`.
