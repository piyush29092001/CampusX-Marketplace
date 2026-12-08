# CampusX Marketplace

[![CI](https://github.com/piyush29092001/CampusX-Marketplace/actions/workflows/ci.yml/badge.svg)](https://github.com/piyush29092001/CampusX-Marketplace/actions/workflows/ci.yml)

A peer-to-peer marketplace where college students buy and sell second-hand items (books,
calculators, cycles, hostel gear) within their own campus. Sign-up is limited to college email
addresses, listings get AI-written descriptions, and buyers chat with sellers in the app.

**Stack:** React 19 · TypeScript · Vite · Tailwind · Zustand — Node.js · Express 5 · MongoDB (Mongoose) ·
Socket.IO · Zod — JWT + Google sign-in (Firebase) · Resend · OpenRouter AI · Upstash Redis —
Jest + Supertest · Docker · GitHub Actions · Vercel

---

## Contents
- [Features](#features)
- [Architecture](#architecture)
- [Engineering decisions](#engineering-decisions)
- [Getting started](#getting-started)
- [Running with Docker](#running-with-docker)
- [Testing](#testing)
- [Continuous integration](#continuous-integration)
- [Deployment](#deployment)
- [API overview](#api-overview)
- [Project structure](#project-structure)
- [Roadmap](#roadmap)

## Features

- **Campus-only accounts:** email + password sign-up for `.edu` / `.ac.in` addresses, confirmed with
  a 6-digit email code (Resend), or Google sign-in (Firebase).
- **Listings:** create, edit, mark as sold, delete; browse with category filter and keyword search.
  Photos are cropped and compressed in the browser, then uploaded straight to Cloudinary.
- **AI listing assistant:** an LLM (via OpenRouter) checks that the item is a real product, suggests a
  category and a price range in INR with a reason, and writes three descriptions (short, medium,
  detailed) for the seller to pick from.
- **Buyer–seller chat:** conversations per product, replies, delete for me / for everyone, unread
  counts, typing indicators and read receipts (Socket.IO), and an email when the receiver is offline.
- **Seller dashboard:** active / sold counts, total views and inquiries per listing.

## Architecture

```mermaid
flowchart LR
    subgraph Browser
        SPA["React SPA<br/>(Vite, lazy-loaded pages)"]
    end
    subgraph API["Express API (TypeScript)"]
        MW["CORS → rate limit → auth (JWT) → Zod validation"]
        C["Controllers"]
        IO["Socket.IO<br/>(long-running server only)"]
    end
    SPA -- "REST /api/*" --> MW --> C
    SPA <-. "WebSocket" .-> IO
    C --> DB[("MongoDB Atlas")]
    IO --> DB
    MW --> R[("Upstash Redis<br/>rate-limit counters")]
    SPA -- "signed direct upload" --> CL["Cloudinary<br/>(listing photos)"]
    C --> AI["OpenRouter (LLM)"]
    C --> M["Resend (email)"]
    SPA --> FB["Firebase Auth<br/>(Google popup)"]
    C -- "verify Google ID token" --> FB
```

- **Two entry points, one app.** `server/app.ts` is the Express app. `server/api/index.ts` runs it as a
  Vercel serverless function (HTTP only). `server/server.ts` runs it as a long-lived process with
  Socket.IO (local development, Docker).
- **Real time:** typing, delivery and read receipts travel over Socket.IO when the API runs as a
  long-lived server. Sending a message always goes through the REST API, so chat keeps working on
  serverless hosting, where WebSockets are not available. There (Vercel) the client polls instead:
  the open chat asks `GET /api/messages/:id/updates?since=` every 4 s for new messages and tick
  changes, and every logged-in tab checks the inbox every 10 s (unread badge, "new message" toast).
  Loading the inbox marks the user's incoming messages *delivered*; viewing a chat marks them *read*.
  Polling pauses while the tab is hidden.

## Engineering decisions

The *why* behind the main choices. Details live in the linked files.

| Decision | Why |
|---|---|
| **Characterization tests before any refactor** (`server/tests`) | The app already had real users. The tests record what every endpoint returns today, and snapshots of the response *shapes* fail if a field the frontend relies on is renamed or removed. Every later change was made against this safety net. |
| **TypeScript, strict mode, on both sides** | Catches mistakes like reading a missing field at compile time. Request types are inferred from Zod schemas, so validation and types can never disagree. |
| **Zod validation at the edge** (`server/validation/schemas.ts`) | Every request body is checked before a controller runs. Product creation uses a whitelist, so a user cannot set fields like `seller` or `views` themselves. |
| **Short sessions + a hard cap** | JWTs expire after 7 days and silent refresh stops after 30 days from the original login, so a stolen token has a limited life. A deleted user's token stops working immediately. |
| **OTP hardening** | Codes come from `crypto.randomInt` (not `Math.random`), each code allows 5 guesses (counted atomically in MongoDB, so parallel requests can't cheat), and resending has a cooldown. |
| **Chat authorization on the server** | The server, not the client, decides who receives a message or socket event; users can only act in conversations they belong to. Offline-email content is HTML-escaped. |
| **Rate limiting in Redis** (`server/rateLimit`) | Serverless instances share no memory, so per-instance counters are easy to bypass. Upstash Redis (HTTP, no open connections) gives one sliding-window counter for all instances. If Redis is down, requests are allowed (fail open) so an outage never locks students out. Emails and IPs are stored only as SHA-256 hashes. |
| **Indexes designed from real queries** | Each index follows the query's filter then sort order (Equality → Sort → Range). Measured: every hot query moved from a full collection scan to an index scan, and MongoDB now reads only the documents it returns (chat history: 1,470 → 50). See [server/README.md](server/README.md#performance). |
| **Opt-in pagination** | `?page=&limit=` was added to My Listings and the inbox without changing the default response, so the deployed frontend kept working unchanged. |
| **Photos on Cloudinary, uploaded directly** | Photos used to be stored as base64 text inside MongoDB, so 12 listings weighed 3.6 MB. The browser now uploads each photo straight to Cloudinary with a short-lived signature from our API (the secret never leaves the server) and only the URL is stored: 12 listings are 7.6 KB and pages load resized WebP/AVIF versions. Existing photos move with a migration script that backs up first, verifies every upload and can be undone. |
| **Code splitting** | Pages, the emoji picker and Firebase load only when needed: the main bundle went from 917 KB to 297 KB (253 → 94 KB gzipped). |
| **Multi-stage Docker images** | The final API image has compiled JavaScript and production dependencies only, runs as a non-root user and has a healthcheck. The client is static files on nginx. |
| **CI without secrets** | Tests use an in-memory MongoDB and mocked email/AI/Firebase, so every pull request can be tested safely, including the full Docker stack. |

## Getting started

**Requirements:** Node.js 22+, npm, and a MongoDB database (local, Docker or a free Atlas cluster).

```bash
git clone https://github.com/piyush29092001/CampusX-Marketplace.git
cd CampusX-Marketplace

cd server && npm install && cp .env.example .env    # fill in .env
cd ../client && npm install && cp .env.example .env # fill in .env
```

Every variable is explained in [server/.env.example](server/.env.example) and
[client/.env.example](client/.env.example). The minimum for a local run is `MONGO_URI` and
`JWT_SECRET` (server) and `VITE_API_URL=http://localhost:5000` (client). Without the optional keys,
the related feature is off: Resend (emails), OpenRouter (AI), Firebase (Google sign-in), Upstash
(shared rate limits; an in-memory store is used instead), Cloudinary (photos are then stored as base64).

Run the API and the client in two terminals:

```bash
cd server && npm run dev    # http://localhost:5000 (auto-reload)
cd client && npm run dev    # http://localhost:5173
```

> Never commit `.env` files. Only the `.env.example` files are tracked.

## Running with Docker

One command starts MongoDB, the API (with Socket.IO) and the web client, with no local Node or MongoDB install:

```bash
docker compose --env-file client/.env up --build
```

- Web: http://localhost:5173 · API: http://localhost:5000 · MongoDB: localhost:27017
- `server/.env` supplies API keys (Resend, OpenRouter). It is read at runtime, never copied into an image.
- `--env-file client/.env` supplies the public Firebase web config for Google sign-in; without it everything else works.
- **Always local:** compose overrides `MONGO_URI`, the Upstash variables and `JWT_SECRET`, so this stack
  never touches the production database or rate-limit store, and its tokens are not valid in production.
- Data is kept in the `mongo-data` volume. `docker compose down` keeps it; `docker compose down -v` deletes it.

| File | What it does |
|---|---|
| `server/Dockerfile` | Two stages: compile TypeScript, then a slim image with production dependencies and `dist/` only, running as the non-root `node` user, with a healthcheck. |
| `client/Dockerfile` | Two stages: Vite build (the `VITE_*` values are build arguments, because they are baked into the JavaScript), then nginx serving the static files. |
| `client/nginx.conf` | Sends unknown paths to `index.html` (React routes), caches hashed `/assets` files for a year and never caches `index.html`. |

## Testing

```bash
cd server
npm test                 # 160+ API tests
npm run test:coverage    # with a coverage report
npm run typecheck

cd ../client
npm run typecheck && npm run lint && npm run build
```

- The API tests call the real Express app over HTTP with Supertest, against an **in-memory MongoDB**;
  they never touch a real database. Email, Firebase and the AI service are mocked.
- They cover auth (OTP, sessions, Google), listings, chat and its socket events, rate limits,
  pagination and error handling.
- A repeatable performance benchmark lives in `server/scripts/benchmark.js`
  (`npx tsx scripts/benchmark.js <label>`).

## Continuous integration

Every pull request and every push to `main` runs [.github/workflows/ci.yml](.github/workflows/ci.yml) on GitHub Actions.
The three jobs run in parallel and need **no secrets**:

| Job | Checks |
|---|---|
| Server | TypeScript typecheck, then all API tests |
| Client | TypeScript typecheck, lint (oxlint), production build |
| Docker | Builds both images, starts MongoDB + API + client with `docker compose`, waits for the healthchecks, then smoke-tests the API, CORS, the nginx React-route fallback, and that the API does not run as root |

A newer push to the same branch cancels the older run.

## Deployment

Production runs on **Vercel** as two projects: the client (static site) and the server (serverless
function, root directory `server`). The server's required environment variables and Vercel settings
are listed in [server/README.md](server/README.md#vercel-deployment-configuration).

- Set `FRONTEND_URL` on the server so CORS allows the deployed client.
- Set `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` for shared rate limits.
- When a release changes both sides, deploy the **client first**, then the server.

## API overview

All responses are JSON: `{ success, data?, message?, error? }`. 🔒 = requires `Authorization: Bearer <token>`.

| Area | Endpoints |
|---|---|
| Auth `/api/auth` | `POST /register`, `POST /verify-email`, `POST /resend-otp`, `POST /login`, `POST /google`, `POST /refresh-session`, 🔒 `GET /me` |
| Products `/api/products` | `GET /` (filter, search, paginate), `GET /:id`, 🔒 `POST /`, 🔒 `PUT /:id`, 🔒 `PUT /:id/status`, 🔒 `DELETE /:id`, 🔒 `GET /my-listings` |
| Messages `/api/messages` 🔒 | `POST /start`, `POST /send`, `GET /conversations`, `GET /:conversationId`, `DELETE /:messageId`, `DELETE /conversations/:conversationId` |
| Dashboard `/api/dashboard` 🔒 | `GET /overview` |
| AI `/api/ai` 🔒 | `POST /analyze-listing` |
| Uploads `/api/uploads` 🔒 | `POST /signature` (signs a direct photo upload to Cloudinary) |

Over a rate limit, the API answers `429 { success: false, error: "RATE_LIMIT", message }` with a
`Retry-After` header.

## Project structure

```
├── client/                  React + Vite single-page app
│   ├── src/pages/           one file per route, lazy-loaded
│   ├── src/components/      shared UI (navbar, image crop, ...)
│   ├── src/services/        Socket.IO client
│   ├── src/store/           Zustand state
│   ├── Dockerfile, nginx.conf
├── server/                  Express API
│   ├── app.ts               the Express app (shared by both entry points)
│   ├── server.ts            long-running server + Socket.IO
│   ├── api/index.ts         Vercel serverless entry
│   ├── routes/ controllers/ middleware/ validation/ models/
│   ├── realtime/            Socket.IO server
│   ├── rateLimit/           rules, middleware, Redis + memory stores
│   ├── tests/               Jest + Supertest API tests
│   ├── scripts/benchmark.js performance benchmark
│   └── Dockerfile
├── docker-compose.yml       MongoDB + API + client
└── .github/workflows/ci.yml CI
```

More backend detail: [server/README.md](server/README.md).

## Roadmap

- Move chat photo attachments to Cloudinary too (they are still stored as base64).
- Run Socket.IO on a long-lived host (or a hosted realtime service) for instant updates and typing
  indicators in production; production uses polling today.
