# Krikbuzz Live — System Architecture

## 1. Overview

Krikbuzz Live is a real-time, mobile-first cricket match centre engineered around three core guarantees:

1. **Sub-second live delivery**: every ball is persisted once, serialized once, and fanned out over WebSockets to all connected fans of a match.
2. **Gapless reconnect replay**: a fan who drops offline reconnects with `since=<lastSeq>` and receives every missed ball in strictly ascending `seq` order *before* live balls resume.
3. **Grounded, non-blocking AI**: per-ball commentary never blocks the live score, and **Ask the Match** answers strictly from stored ball-by-ball facts with explicit refusal outside the data scope.

---

## 2. System Diagram

```mermaid
flowchart LR
  subgraph Client["Web Client (React 18 + Vite + Tailwind PWA)"]
    UI["Scoreboard · Feed · Scorecard · Predict · Chat · Ask AI (Voice)"]
    SW["Service Worker (sw.js) — Offline Scorecard & Wicket Alerts"]
    Fallback["Standalone Demo Adapter (Vercel preview without backend)"]
  end

  subgraph Edge["Edge / Load Balancer (Nginx)"]
    LB["Least-Conn LB (/api & /ws Upgrade)"]
  end

  subgraph API["Stateless API + Stateful WS Nodes"]
    N1["api-1 (Leader: Simulator ON)"]
    N2["api-2 (Follower: Simulator OFF)"]
  end

  Redis["Redis Pub/Sub (krikbuzz:events)"]
  SQLite["SQLite (sql.js — Atomic Disk Flush)"]
  AI["AI Layer (Gemini / Groq / OpenRouter + Grounded Fallback)"]

  UI <-->|HTTPS REST + WSS /ws?matchId&since| LB
  LB <--> N1
  LB <--> N2
  N1 <--> Redis
  N2 <--> Redis
  N1 --> SQLite
  N2 --> SQLite
  N1 -. async non-blocking .-> AI
```

---

## 3. Repository Structure

| Path | Responsibility |
| --- | --- |
| `server/src/index.ts` | Process bootstrap, HTTP listener, graceful shutdown |
| `server/src/app.ts` | Express routes, auth/RBAC middleware, pagination, static SPA serving (`404` on missing assets, `no-cache` on `index.html`/`sw.js`) |
| `server/src/ws.ts` | `/ws` WebSocket hub, room registry, heartbeat ping/pong, buffer-and-drain reconnect replay |
| `server/src/cricket.ts` | Pure deterministic scorecard engine (legal balls, wides, no-balls, byes, leg-byes, strike rotation, `X.6` over labels, locking, `10/3/0` scoring) |
| `server/src/simulator.ts` | Always-live `demo` ball simulator (`2.5s` interval, loops across match cycles with strictly monotonic `seq`) |
| `server/src/db.ts` | SQLite (`sql.js`) schema, indexes, unique prediction constraint, atomic file flush, paginated queries |
| `server/src/auth.ts` | `scrypt` salted password hashing, `timingSafeEqual`, Bearer JWT signing/verification, `requireAuth` / `requireAdmin` |
| `server/src/chat.ts` | Sliding-window rate limiter (`5` messages / `10s` per user per match) |
| `server/src/ai.ts` | Non-blocking per-ball commentary, layered chat moderation (`422`), grounded **Ask the Match** with numeric verifier, and innings summaries (3 highlights) |
| `server/src/pubsub.ts` | Event bus: in-memory by default, Redis pub/sub when `REDIS_URL` is configured (`G1`) |
| `client/src/` | Mobile-first React PWA (black theme), responsive header/bottom nav, Manhattan over chart, pagination, voice Q&A, offline cache |
| `client/public/sw.js` | Network-first HTML navigation, offline API scorecard cache, notification click handler |
| `vercel.json` / `render.yaml` | Deployment configs for Vercel static frontend and Render WebSocket backend |
| `docker-compose.yml` / `nginx.conf` | Two-instance Redis pub/sub cluster setup behind Nginx |

---

## 4. Ball Delivery & Non-Blocking AI Flow

```mermaid
sequenceDiagram
  participant Sim as Simulator / Admin API
  participant DB as SQLite
  participant Bus as PubSubBus (Memory / Redis)
  participant WS as WS Hub (all rooms)
  participant Fan as Connected Fans
  participant AI as AI Layer (async)

  Sim->>DB: Insert ball (match_id, seq) + settle completed over
  Sim->>Bus: Publish { type: "ball", seq, ball, scorecard }
  Bus->>WS: Deliver event
  WS->>Fan: Single JSON.stringify() broadcast (< 100ms p95 @ 50 clients)
  Sim-->>AI: Fire-and-forget commentary generation (does NOT block)
  AI->>DB: UPDATE balls SET commentary = ...
  AI->>Bus: Publish { type: "commentary", seq, commentary }
  Bus->>WS: Patch live feed card seamlessly
```

---

## 5. Reconnect Replay Protocol (Zero Gaps, Zero Duplicates)

Implemented in `server/src/ws.ts` for `/ws?matchId=<id>&since=<seq>`:

1. **Immediate registration in replay mode**: The socket joins the match room immediately with `replaying = true` and an empty per-socket `buffer = []`.
2. **Buffer concurrent live events**: Any live ball arriving from `PubSubBus` *while* SQLite is queried is pushed to `client.buffer` instead of sent out of order.
3. **Ordered catch-up**: Query `SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC` and send every missed ball sequentially, updating `lastSentSeq`.
4. **Deduplicated drain**: Sort `client.buffer` by `seq`, skip any ball with `seq <= lastSentSeq`, flush the rest, flip `replaying = false`, and emit `{ type: "replay_complete" }`.

The `demo` simulator increments `cycle` when a match ends while keeping `seq` **strictly monotonically increasing forever**, so reconnecting across match resets never produces duplicate or backwards sequence numbers.

---

## 6. AI Grounding & Anti-Hallucination Design

1. **Pre-flight scope refusal (`Ask the Match`)**: Questions outside the stored ball dataset (weather, player salaries, career history, ball speed, umpires, future predictions) are refused before invoking any LLM.
2. **Deterministic exact-stat resolver**: Core questions (top scorer, best bowler, score/CRR, target/RRR, extras, sixes, fours, partnership, fall of wickets, last ball, match summary) are answered directly from `computeScorecard()` — mathematically impossible to fabricate.
3. **Strict LLM grounding + numeric verifier**: When an LLM API key (`GEMINI_API_KEY`, `GROQ_API_KEY`, or `OPENROUTER_API_KEY`) is configured, only the structured `MatchFacts` JSON is sent. Before returning any answer, commentary, or innings summary, `verifyNumbersInFacts()` checks every numeric token exists in the facts object; any ungrounded figure triggers a safe fallback/refusal.
4. **Layered chat moderation**: Deterministic profanity/harassment/scam regex rules run first (no false positives on cricket slang like *"killing it"* or *"smashed"*), followed by optional LLM classification. Violations return **HTTP 422** without persisting or broadcasting.

---

## 7. Security, Integrity & Pagination

- **Auth & RBAC**: Salted `scrypt` password hashes compared with `crypto.timingSafeEqual`. Public `POST /api/auth/signup` always assigns `role: "fan"` (ignores any client-supplied role). `POST /api/matches/:id/simulate` requires `admin` (`401` guest, `403` fan, `200` admin).
- **Prediction Integrity**: Locking (`409`) triggers on the first delivery of an over (including extras). Duplicate predictions are blocked at both the app layer and SQLite `UNIQUE(match_id, cycle, user_id, innings, over_number)`. Scoring (`10` exact / `3` adjacent / `0` miss) runs automatically when an over finishes.
- **Pagination**:
  - `GET /api/matches/:id/balls?since=<seq>&limit=<n>&offset=<m>&order=asc|desc` (omitting `limit` keeps full replay contract intact)
  - `GET /api/matches/:id/leaderboard?page=<p>&limit=<n>`
  - `GET /api/matches/:id/predictions/me?page=<p>&limit=<n>`
  - `GET /api/matches/:id/chat?limit=<n>&before=<iso>` (cursor pagination)

---

## 8. Multi-Instance Scaling & What Breaks First at 100,000 Fans

| Bottleneck at 100k Fans | Why It Breaks First | Production Fix |
| --- | --- | --- |
| Single-node WebSocket hub | Memory & file descriptor ceiling (~10–25k sockets/process) | Horizontally scale stateless WS gateway pods behind L4/L7 LB with Redis Pub/Sub / NATS |
| Reconnect storm (thundering herd) | Upstream blip triggers 100k simultaneous `since=<seq>` DB queries | Jittered exponential backoff, Redis ring buffer of the last 200 balls, CDN-cached snapshots |
| SQLite single-writer DB | `sql.js` flushes the whole DB file on writes | Move users/predictions/chat to PostgreSQL (pooled + read replicas) and balls to Redis Streams / Kafka |
| Chat broadcast & moderation | O(N × M) fan-out plus LLM latency spikes | Shard chat into rooms, sample/batch broadcasts, Redis Lua sliding-window rate limiter, async moderation queue |
| Over-end prediction scoring | Synchronous scoring loop for 100k picks blocks event loop | Queue batch SQL updates in background workers and maintain top-100 leaderboard via Redis Sorted Sets (`ZINCRBY`) |

---

## 9. Deployment Modes

- **Local / Self-hosted (`npm run build && npm start`)**: Single Express process serving API, `/ws`, live simulator, SQLite persistence, and built `client/dist` PWA on `:4000`.
- **Multi-instance Docker (`docker compose up --build`)**: `redis` + `api-1` (leader) + `api-2` (follower) behind `nginx`.
- **Vercel (`vercel.json`)**: Serves the built React PWA (`client/dist`). Set `VITE_API_BASE_URL` and `VITE_WS_URL` to a stateful Node backend (e.g. `render.yaml`) for multi-user WebSockets; without a backend URL, Vercel automatically runs in **Standalone Demo Mode** so evaluators can explore all features live immediately.
