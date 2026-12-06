# CampusX Marketplace

[![CI](https://github.com/piyush29092001/CampusX-Marketplace/actions/workflows/ci.yml/badge.svg)](https://github.com/piyush29092001/CampusX-Marketplace/actions/workflows/ci.yml)

A peer-to-peer college marketplace where students can easily buy and sell products securely within their campus community. Features a custom "Lumina" high-contrast semantic terminal aesthetic.

## Features

- **Product Marketplace**: Browse, filter by category, and search for products sold by peers.
- **Product Details & Inquiries**: View product specifics and contact sellers directly.
- **Real-Time Messaging**: Implemented with Socket.io for instant chat and inquiries ("Ping Seller").
- **Authentication**: Secure JWT-based sessions, Email/Password with OTP verification (via Resend), and Google Sign-In (via Firebase).
- **AI-Assisted Listing Creation**: AI model (Google Gemma via OpenRouter) helps auto-generate professional product descriptions.
- **Image Editing & Uploads**: In-browser image cropping and fast Cloudinary-based image uploads.
- **Seller Dashboard**: Manage, edit, and delete your own active listings.
- **Security Check**: Restricted signups matching authorized college-specific `.edu` or `.ac.in` emails.

## Tech Stack

**Frontend:**
- React (Vite)
- Tailwind CSS
- Zustand (State Management)
- Socket.io-client
- Firebase (for Google Auth Popup)
- React Easy Crop, Browser Image Compression

**Backend:**
- Node.js & Express.js
- MongoDB & Mongoose
- Socket.io (Real-time events)
- Firebase Admin SDK (Google Token Verification)
- Cloudinary & Multer (Image hosting)
- Resend API (OTP emails)

## Project Structure

```
collage_marketplace/
├── client/          # Vite + React frontend application
├── server/          # Node.js + Express backend application
├── README.md        # You're reading this!
└── .gitignore       # Root ignore file for node_modules and secrets
```

## Installation

1. Copy or clone this repository to your local machine:
   ```bash
   git clone <repository-url>
   cd collage_marketplace
   ```

2. Install backend dependencies:
   ```bash
   cd server
   npm install
   ```

3. Install frontend dependencies:
   ```bash
   cd ../client
   npm install
   ```

## Environment Setup

You must provide your own environment variables to securely run this application.

1. In the `server` directory, copy `.env.example` to `.env`:
   ```bash
   cp server/.env.example server/.env
   ```
2. In the `client` directory, copy `.env.example` to `.env`:
   ```bash
   cp client/.env.example client/.env
   ```
3. Fill in the required secrets (MongoDB URI, JWT Secret, Firebase Config, Resend API key, OpenRouter API Key) in these local `.env` files.
4. **Never commit `.env` files to Git.**

## Running Locally

To run the application, you will need two separate terminal windows.

**Terminal 1 (Backend):**
```bash
cd server
npm run dev      # Alternatively: npx nodemon server.js
```

**Terminal 2 (Frontend):**
```bash
cd client
npm run dev      # Starts Vite on port 5173
```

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

Production still deploys to Vercel; these images are for local development, CI and any future container host.

## Continuous Integration

Every pull request and every push to `main` runs [.github/workflows/ci.yml](.github/workflows/ci.yml) on GitHub Actions.
The three jobs run in parallel and need **no secrets**:

| Job | Checks |
|---|---|
| Server | TypeScript typecheck, then all API tests (Jest + Supertest on an in-memory MongoDB; Resend, Firebase and OpenRouter mocked) |
| Client | TypeScript typecheck, lint (oxlint), production build |
| Docker | Builds both images, starts MongoDB + API + client with `docker compose`, waits for the healthchecks, then smoke-tests the API, CORS, the nginx React-route fallback, and that the API does not run as root |

A newer push to the same branch cancels the older run. To make the checks mandatory, enable branch
protection on `main` in GitHub (Settings → Branches → require the CI checks to pass).
