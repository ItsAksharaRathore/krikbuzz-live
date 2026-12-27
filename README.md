# Krikbuzz Live

A real-time, mobile-first cricket match centre with AI commentary, over-bucket predictions, live leaderboard, moderated fan chat, grounded **Ask the Match** Q&A (with voice input), PWA offline scorecard, and Redis pub/sub scaling.

## Quickstart

```bash
npm install
npm run build
npm start
```

Open **http://localhost:4000** — the backend serves the built React PWA, REST API, WebSocket hub, and the always-live `demo` match simulator (one ball every `2.5s`, looping forever with strictly monotonic `seq`).

For local hot-reload development (two terminals):

```bash
npm run dev          # API + WS on http://localhost:4000
npm run dev:client   # Vite dev server on http://localhost:5173 (proxies /api & /ws)
```

### Environment Variables

Copy `.env.example` to `.env` if you want to customize settings:

- `GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY` — optional LLM providers for commentary, moderation, innings summaries, and Ask the Match. When blank, Krikbuzz uses a **zero-hallucination deterministic grounded fallback engine** so every feature works offline out-of-the-box.
- `REDIS_URL` — optional Redis pub/sub endpoint (`docker-compose up --build` starts **2 API instances + Redis + Nginx**).
- `ADMIN_EMAIL` / `ADMIN_PASSWORD` — defaults to `admin@krikbuzz.live` / `admin123`.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Web Client (React PWA)"]
    UI["Scoreboard / Feed / Predict / Chat / Ask AI (Voice)"]
    SW["Service Worker (Offline Scorecard + Wicket Alerts)"]
  end

  subgraph Edge["Load Balancer (Nginx)"]
    LB["/api & /ws (Upgrade)"]
  end

  subgraph Cluster["Krikbuzz API Instances (G1)"]
    A1["api-1 (Leader Simulator)"]
    A2["api-2 (Follower)"]
  end

  Redis["Redis Pub/Sub (krikbuzz:events)"]
  DB["SQLite (sql.js, atomic disk flush)"]
  AI["Grounded AI Layer (Gemini/Groq/OpenRouter + Verifier)"]

  UI <-->|REST + WS /ws?matchId&since| LB
  LB <--> A1
  LB <--> A2
  A1 <--> Redis
  A2 <--> Redis
  A1 --> DB
  A2 --> DB
  A1 -. async non-blocking .-> AI
```

---

## API Contract

| Endpoint | Method | Auth | Purpose |
| --- | --- | --- | --- |
| `/api/health` | `GET` | Public | `{ "status": "ok", ... }` |
| `/api/auth/signup` | `POST` | Public | `{ email, password, name }` → `201 { token, user }` (always assigns `role: "fan"`) |
| `/api/auth/login` | `POST` | Public | `{ email, password }` → `200 { token, user }` |
| `/api/auth/me` | `GET` | Bearer | Current authenticated user |
| `/api/matches` | `GET` | Public | List of matches including always-live `demo` |
| `/api/matches/:id` | `GET` | Public | Full match metadata + authoritative scorecard |
| `/api/matches/:id/balls?since=<seq>` | `GET` | Public | `{ balls: [...] }` every ball with `seq > since`, ascending |
| `/ws?matchId=<id>&since=<seq>` | `WS` | Public | Replays missed balls in order before live balls (`{ type: "ball", seq, ... }`) |
| `/api/matches/:id/predictions` | `POST` | Bearer | `{ innings, over, bucket }` (`0-5`, `6-10`, `11+`); `409` if locked or duplicate |
| `/api/matches/:id/leaderboard` | `GET` | Public | Live prediction leaderboard (`10` exact, `3` adjacent, `0` miss) |
| `/api/matches/:id/chat` | `POST` | Bearer | `{ text }`; rate-limited `5/10s` (`429`); AI moderation (`422`) |
| `/api/matches/:id/ask` | `POST` | Optional | `{ question }` → `{ answer, grounded, refused, source }` |
| `/api/matches/:id/simulate` | `POST` | **Admin only** | `401` unauth, `403` fan, `200` advances match by 1 ball |

---

## Verification & Tests

```bash
npm test             # Unit tests (scorecard math, extras, locking, scoring, AI guardrails)
npm run test:contract # End-to-end REST & WebSocket contract tests
npm run test:load    # 50 concurrent WS clients latency test (< 1s) + reconnect replay test
```

---

## Deployment (Vercel + Backend)

### Option A: Deploy Frontend on Vercel (Instant Preview)
This repository includes [`vercel.json`](vercel.json) configured for the Vite React PWA (`client/dist`):

1. Push this project to a GitHub repository (`.gitignore` excludes `.env`, `node_modules`, `dist`, and local DB files).
2. Go to [vercel.com/new](https://vercel.com/new) and import the repository — Vercel automatically reads `vercel.json` and builds `client/dist`.
3. **Without** a backend URL, the deployed Vercel site runs in **Standalone Demo Mode** automatically so every feature (live ticking match, scoreboard, Manhattan over chart, predictions, moderated chat, Ask the Match with voice, AI innings summaries) works immediately with zero errors.

### Option B: Full-Stack Live WebSockets (Vercel + Render / Railway / Fly.io)
Because Vercel Serverless Functions do not keep persistent WebSocket connections or background simulators running:

1. Deploy the `server/` backend on a stateful Node host using the included [`render.yaml`](render.yaml) Blueprint (or `Dockerfile`).
2. In your Vercel project → **Settings → Environment Variables**, add:
   - `VITE_API_BASE_URL=https://your-backend-url.onrender.com`
   - `VITE_WS_URL=wss://your-backend-url.onrender.com/ws`
3. Redeploy on Vercel. The frontend automatically switches to full live WebSocket + SQLite persistence + multi-user chat & leaderboard.

---

## Multi-Instance Scaling with Redis Pub/Sub (G1)

```bash
docker compose up --build
```

Spins up `redis`, `api-1` (leader running the simulator), `api-2` (follower serving HTTP + WS), and `nginx` load-balancing `/api` and `/ws` on `http://localhost:4000`. Events published on `api-1` propagate over Redis channel `krikbuzz:events` to WebSocket clients connected to `api-2`.

---

## Walkthrough Q&A Notes

### 1. How does a reconnecting fan get missed balls without gaps or duplicates?
In `server/src/ws.ts`, every socket connecting to `/ws?matchId=demo&since=<seq>` follows a strict 4-step protocol:
1. The socket is registered immediately into the match room with `replaying = true` and a per-socket `buffer = []`.
2. While replaying, any live ball arriving from `PubSubBus` is appended to `client.buffer` instead of sent out-of-order.
3. The hub queries SQLite (`WHERE match_id = ? AND seq > ? ORDER BY seq ASC`) and sends every missed ball in ascending `seq`, tracking `lastSentSeq`.
4. The hub sorts and drains `client.buffer`, skipping any ball with `seq <= lastSentSeq`, flips `replaying = false`, and sends `{ type: "replay_complete" }`.

Additionally, the `demo` simulator keeps `seq` strictly monotonically increasing **across match cycle resets**, so a client reconnecting across an innings/match boundary never experiences a backwards `seq`.

### 2. How do we stop the AI from inventing stats?
1. **Non-blocking commentary (M6a)**: Balls are persisted and broadcast immediately; commentary runs asynchronously from a structured single-ball JSON packet and falls back to a fact-template line if unavailable or if `verifyNumbersInFacts` detects any ungrounded number.
2. **Pre-flight refusal guard (M6b)**: Questions outside the stored ball schema (weather, salaries, career stats, ball speeds, umpires, future predictions) are refused before invoking any LLM.
3. **Deterministic stat resolver**: Core stat queries (top scorer, best bowler, score/CRR, target/RRR, extras, sixes, fours, partnership, fall of wickets, last ball) are answered directly from the pure `computeScorecard` snapshot — mathematically impossible to hallucinate.
4. **Numeric output verifier**: When an LLM answers open-ended questions from `MatchFacts` JSON, `verifyNumbersInFacts()` checks every number token in the LLM output exists in the facts object. Any fabricated figure is rejected and replaced with a safe refusal.

### 3. What breaks first at 100,000 concurrent fans?
1. **Single-node WebSocket hub memory & file descriptors**: 100k TLS/WS sockets exceed one Node.js process's comfortable heap/event-loop budget (`~10–25k` sockets per pod depending on RAM). **Fix**: horizontally scale stateless WS gateway pods behind L4/L7 LB with Redis Pub/Sub (or NATS/Kafka fan-out) and serialize JSON once per delivery.
2. **Reconnect storm (thundering herd)**: If the upstream stadium feed blinks or a pod restarts, 100k phones reconnect simultaneously hitting `/ws?since=<seq>` against the DB. **Fix**: jittered exponential backoff on clients, ring-buffer cache of the last 200 balls in Redis memory (avoiding DB reads for recent disconnects), and CDN caching for initial match snapshots.
3. **SQLite single-writer bottleneck**: `sql.js` persists the entire DB image to disk on flush. **Fix**: migrate to PostgreSQL (connection pooled with read replicas) for users, predictions, and chat, and Redis Streams / Kafka for the append-only ball log.
4. **Chat fan-out & LLM moderation latency**: 100k fans sending messages creates O(N × M) broadcast traffic. **Fix**: shard/sample chat into rooms, push moderation onto async worker queues for high volume, and keep rate limiting in Redis (Lua sliding window) instead of per-instance memory.
5. **Prediction settlement write spike**: Scoring 100k predictions in one synchronous loop at over end blocks the event loop. **Fix**: run bulk SQL updates in a background worker queue using batched transactions (`UPDATE predictions SET ... WHERE ...`) and push aggregated leaderboard top-100 from a Redis sorted set (`ZINCRBY`).
