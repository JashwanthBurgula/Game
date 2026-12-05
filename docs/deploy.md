# Deployment Guide

## 1. Static Frontend Client (`@apex/client` -> Cloudflare Pages / Vercel)

1. Connect this repository to **Cloudflare Pages** (or Vercel/Netlify).
2. Configure build settings:
   - **Build command**: `npm run build --workspace=@apex/shared && npm run build --workspace=@apex/client`
   - **Build output directory**: `apps/client/dist`
   - **Environment variable**: `VITE_WS_URL=wss://your-fly-app.fly.dev`
3. Deploy — all Rapier WASM (`@dimforge/rapier3d-compat`), Three.js shaders, procedural Web Audio synthesis, and React UI bundle statically with zero backend API calls outside the game WebSocket URL.

---

## 2. Authoritative WebSocket Game Server (`@apex/server` -> Fly.io `bom` / `sin`)

Build and run the multi-stage Docker container from the monorepo root:

```bash
docker build -f apps/server/Dockerfile -t apex-kart-server .
docker run -p 3001:3001 apex-kart-server
```

Verify health endpoint:

```bash
curl http://localhost:3001/health
```

### Fly.io Deployment (`bom` Mumbai or `sin` Singapore)

1. Launch with the root build context:
   ```bash
   fly launch --dockerfile apps/server/Dockerfile --region bom --no-deploy
   ```
2. Set internal port to `3001` in `fly.toml` (`[http_service] internal_port = 3001`) so `wss://` WebSockets terminate TLS at Fly's edge and forward to port `3001`.
3. If adding SQLite persistent leaderboards in Phase 8A, mount a persistent volume at `/data` (`[mounts] source = "apex_data" destination = "/data"`).
4. Deploy:
   ```bash
   fly deploy --dockerfile apps/server/Dockerfile
   ```
