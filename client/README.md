# CollegeMart Client

React 19 + TypeScript single-page app, built with Vite and styled with Tailwind CSS.
See the [main README](../README.md) for the full project.

```bash
npm install
cp .env.example .env   # VITE_API_URL=http://localhost:5000 for local development
npm run dev            # http://localhost:5173
```

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with hot reload |
| `npm run typecheck` | TypeScript check, no output files |
| `npm run lint` | oxlint |
| `npm run build` | Production build into `dist/` |
| `npm run preview` | Serves the production build locally |

## Layout

| Folder | What lives there |
|---|---|
| `src/pages/` | One component per route. All except Home are lazy-loaded (`React.lazy`), so each page downloads only when it is opened. |
| `src/components/` | Shared UI: navbar, bottom navigation, image crop modal |
| `src/services/` | Socket.IO client (one shared connection) |
| `src/store/` | Global state (Zustand): session and user |
| `src/types/` | Shared TypeScript types: API responses and socket events |
| `src/utils/` | Helpers, e.g. turning API error codes into user-facing messages |
| `src/firebase.ts` | Firebase setup for Google sign-in. It is loaded on demand only. |

## Environment

`VITE_*` variables are compiled into the JavaScript at build time, so they are **public**. Only put
values here that are safe for anyone to see (the API URL and the Firebase web config). Never put a secret here.

## Deployment

Vercel builds with `npm run build`. `vercel.json` sends every path to `index.html` so React Router
handles it. The Docker image does the same with nginx (`nginx.conf`).
