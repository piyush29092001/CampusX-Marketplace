# CollegeMart Backend

This is the Express backend for the CollegeMart Marketplace application, written in TypeScript (strict mode).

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

## Performance

```bash
npx tsx scripts/benchmark.js <label>   # writes scripts/benchmark-results/<label>.json
```

The benchmark seeds an **in-memory** MongoDB (300 listings with 2 base64 photos each,
40 conversations, ~1,500 messages), calls the real app over HTTP, and asks MongoDB to
explain the hot queries. It never touches the real database.

**Indexes** (declared in the models, built by Mongoose on startup):

| Collection | Index | Serves |
|---|---|---|
| products | `{status, createdAt:-1}` | home / search feed |
| products | `{status, category, createdAt:-1}` | category filter |
| products | `{seller, createdAt:-1}` | My Listings, dashboard |
| conversations | `{participants, lastMessageAt:-1}` | inbox |
| messages | `{conversation, createdAt:-1}` | chat history |
| messages | `{receiver, status}` | unread counts, mark as read |

Result (`before.json` → `after.json`): all 8 hot queries went from a full collection scan
(COLLSCAN) to an index scan (IXSCAN), and MongoDB now reads only the documents it returns
(e.g. chat history: 1,470 → 50 read; feed: 300 → 12). Response times at this data size are
unchanged, because they are dominated by the size of base64 photos in the responses
(feed 3.6 MB, My Listings 18 MB). Moving photos to Cloudinary fixes that (below).

**Opt-in pagination:** `GET /api/products/my-listings` and `GET /api/messages/conversations`
accept `?page=&limit=` (limit max 50). Without them, responses are exactly as before; with them,
a `pagination: { total, limit, page, pages }` object is added.

**Frontend:** pages are lazy-loaded (`React.lazy`), and Firebase and the emoji picker load only
when needed. Main bundle: 917 KB (253 KB gzip) → 297 KB (94 KB gzip).

**Photos on Cloudinary** (`npx tsx scripts/benchmark.js cloudinary --cloudinary`, same data with
photo URLs instead of base64):

| Endpoint | base64 in MongoDB | Cloudinary URLs |
|---|---|---|
| Search page (12 listings) | 3.6 MB, 46 ms | 7.6 KB, 11 ms |
| My Listings (60) | 18 MB, 174 ms | 32 KB, 11 ms |
| Inbox (40 conversations) | 12 MB, 115 ms | 27 KB, 13 ms |

## Listing photos (Cloudinary)

Set `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` (see `.env.example`).
Without them, photos are stored as base64 exactly as before.

1. The browser asks `POST /api/uploads/signature` (login required, rate limited) for a signature.
2. The API signs the folder, timestamp and allowed formats with the API secret, which never
   leaves the server; the signature is valid for one hour and only for our folder.
3. The browser uploads each photo straight to Cloudinary and sends only the returned URLs
   with the listing. Photo bytes never pass through the serverless function (4.5 MB body limit).
4. Pages request resized WebP/AVIF versions (`f_auto,q_auto,w_…`) for cards and thumbnails.
5. Photos a seller removes, and photos of deleted listings, are deleted from Cloudinary
   (our folder only; best effort, never fails the request).

The `images` field is still an array of strings, so the API response shape did not change.

### Migrating existing base64 photos

`scripts/migrate-images.ts`, run from `server/` with the production `MONGO_URI` and Cloudinary
keys in `.env`. Take an Atlas snapshot first as an extra safety net.

```bash
npx tsx scripts/migrate-images.ts                       # 1. dry run: counts, changes nothing; prints the DB host
npx tsx scripts/migrate-images.ts --backup              # 2. originals -> scripts/backups/<time>.jsonl (git-ignored)
npx tsx scripts/migrate-images.ts --apply --backup-file=<file> --confirm-host=<host> --limit=5   # 3a. try 5 listings
npx tsx scripts/migrate-images.ts --apply --backup-file=<file> --confirm-host=<host>             # 3b. the rest
npx tsx scripts/migrate-images.ts --verify              # 4. no base64 left, every photo loads
npx tsx scripts/migrate-images.ts --restore --backup-file=<file> --confirm-host=<host>           # undo, if needed
```

- Only listings in the backup are migrated; each photo is verified (uploaded bytes and the URL
  serving an image) before the listing switches to the URLs; a listing is all-or-nothing.
- The switch is conditional, so a seller editing a listing during the run is never overwritten.
- Re-running is safe: each photo has a fixed id (`<listing id>_<position>`), so it is overwritten,
  not duplicated.
- Keep the backup file until `--verify` is clean and the site has been checked; then delete it.
  `--restore` puts back the images from the backup, also over later edits, so use it only right
  after a failed migration.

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
- Vercel's compile step does not fail on type errors. CI runs `npm run typecheck` on every pull request; run it locally before deploying a hotfix.

### Required Environment Variables
Add ALL of these variables in the Vercel Dashboard BEFORE deployment:
- `MONGO_URI` *(Required: The backend now uses caching to keep DB alive in serverless environment)*
- `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` *(Required for real rate limiting, see above)*
- `CLOUDINARY_CLOUD_NAME`, `CLOUDINARY_API_KEY`, `CLOUDINARY_API_SECRET` *(Listing photos on Cloudinary, see above)*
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
