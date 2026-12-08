# CollegeMart API: long-running Express + Socket.IO server (server.ts).
# Vercel does not use this file; it deploys api/index.ts as a serverless function.
#
#   docker build -t collegemart-server ./server
#   docker run --env-file server/.env -p 5000:5000 collegemart-server

# ---- 1. build: install everything (TypeScript is a dev dependency) and compile ----
FROM node:22-bookworm-slim AS build
WORKDIR /app
# Copy only the lockfile first: Docker caches this layer, so code edits don't reinstall packages.
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run compile

# ---- 2. runtime: production dependencies + compiled JS only ----
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    PORT=5000
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist

# Never run as root: the official image ships an unprivileged "node" user.
USER node
EXPOSE 5000

# GET / answers 200 when the HTTP server is up. (Node 22 has fetch built in; slim has no curl.)
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
    CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||5000)+'/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Run node directly (not "npm start") so SIGTERM from "docker stop" reaches the app.
CMD ["node", "dist/server.js"]
