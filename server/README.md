# CampusX Backend

This is the Express backend for the CampusX Marketplace application, written in TypeScript (strict mode).

## Local Development

Start the local server containing Socket.io integration (auto-reloads on save):
```bash
npm install
npm run dev          # tsx watch server.ts
```

Other scripts:
```bash
npm run typecheck    # tsc --noEmit: type errors only, no output files
npm run compile      # tsc: emits JavaScript into dist/
npm start            # node dist/server.js (run compile first)
```

> The compile script is deliberately not called `build`: Vercel runs a `build` script
> automatically, and the serverless function does not need one (see below).

## Project layout

| Folder | What lives there |
|---|---|
| `api/index.ts` | Vercel serverless entry (HTTP only, no Socket.IO) |
| `server.ts` | Long-running server: HTTP + Socket.IO (local dev, Docker) |
| `app.ts` | Express app: CORS, routes, error handler |
| `routes/`, `controllers/`, `middleware/` | Request handling |
| `validation/schemas.ts` | Zod schemas for every request body; request types are inferred from them |
| `types/api.ts` | Response shapes (the contract with the frontend) |
| `types/socket.ts` | Typed Socket.IO events |
| `models/` | Mongoose models with TypeScript interfaces |
| `realtime/` | Holds the Socket.IO server when one is running |
| `config/env.ts` | Typed access to environment variables |
| `rateLimit/` | Rate limiting: rules (`rules.ts`), Express middleware, Redis and in-memory stores |

Local development uses `PORT` (usually 5000), `MONGO_URI`, and other environment variables defined in `.env`.

## Rate limiting

Abusable or expensive routes are rate limited (login, sign-up, OTP, Google sign-in,
AI analysis, messages, new listings). All limits live in `rateLimit/rules.ts`.

- **Production (Vercel):** set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`.
  Every serverless instance then shares one counter in Upstash Redis. Without them each
  instance counts on its own, which an attacker can spread requests across.
- **Local:** leave them empty; an in-memory store is used.
- Over the limit: `429 { success: false, error: 'RATE_LIMIT', message }` with a `Retry-After` header.
- If Redis is unreachable, requests are allowed (fail open) and the error is logged.
- Per-IP limits use the real client IP on Vercel (`trust proxy` is enabled only there).

## Tests

```bash
npm test               # run all API tests
npm run test:coverage  # same, with a coverage report
```

- Jest + Supertest call the real Express app (`app.ts`) over HTTP.
- MongoDB is an in-memory server (`mongodb-memory-server`), so tests **never touch the real database**.
  The first run downloads a MongoDB binary (the archive can be several hundred MB on Windows,
  about 75 MB once extracted) into `node_modules/.cache`; this is disabled during `npm install`
  so Vercel builds don't download it.
- Resend, Firebase Admin and OpenRouter are mocked (`tests/setup/mocks.js`): tests are offline and free.
- `tests/__snapshots__` hold the **shape** (field names and types) of every response. If a change renames
  or removes a field the frontend uses, a snapshot fails. Update snapshots (`npx jest -u`) only for an
  intended API change.
- Tests named `CURRENT BEHAVIOUR: ...` document known bugs. When a bug is fixed, that test is updated
  in the same commit.

## Vercel Deployment Configuration

The backend contains required configuration natively to deploy as a Vercel Serverless Function without any extra code changes.

### Root Directory
When deploying in Vercel, the Root Directory should be set to: `server` (or if your project is from the repo root, set the root directory in project settings accordingly).

### Build & Entry Configuration
- No build command is required: Vercel's Node runtime compiles `api/index.ts` and the
  TypeScript files it imports.
- `vercel.json` rewrites every request to the `/api` function (`api/index.ts`).
- `api/index.ts` imports the Express app (`app.ts`); Socket.IO does not run on Vercel.
- Vercel's compile step does not fail on type errors. Run `npm run typecheck` (and, later, CI) before deploying.

### Required Environment Variables
Add ALL of these variables in the Vercel Dashboard BEFORE deployment:
- `MONGO_URI` *(Required: The backend now uses caching to keep DB alive in serverless environment)*
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` *(Required for real rate limiting, see above)*
- `JWT_SECRET`
- `JWT_EXPIRE`
- `NODE_ENV`
- `OPENROUTER_API_KEY`
- `OPENROUTER_MODEL`
- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL`
- `FRONTEND_URL` *(Required: E.g., `https://your-frontend.vercel.app` - enables precise CORS rules for production)*

### Post-Deployment Testing
1. Visit the deployment URL: `https://your-deployment.vercel.app/api/products`
2. You should see JSON output or standard Express API responses indicating the database has successfully connected.
