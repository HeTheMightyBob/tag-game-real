# Tag

Multiplayer top-down tag. One tagger hunts; everyone else hides. After each round, players can place map objects (launch pads, teleporters, smoke launchers, barriers).

## Local

```bash
npm install
npm start
```

Open http://localhost:3000

## Deploy on Render

1. Push this folder to a **GitHub** (or GitLab / Bitbucket) repo.
2. Go to [https://dashboard.render.com](https://dashboard.render.com) → **New** → **Web Service**.
3. Connect the repo.
4. Render should pick up `render.yaml`. If you configure manually:
   - **Runtime:** Node
   - **Build command:** `npm install`
   - **Start command:** `npm start`
   - **Health check path:** `/healthz`
5. Create the service (Free plan is fine).
6. When it goes live, open the `*.onrender.com` URL and share room codes or invite links (`?room=CODE`).

### Notes

- WebSockets are required; Render supports them on web services.
- Free instances **spin down** after idle time. The first load after a while can take ~30–60s.
- Rooms live only in memory. Redeploys and sleeps clear active games.
- No database or extra env vars needed. `PORT` is set by Render automatically.
