# Twiggy Genie

Food ordering over MCP. The project includes a commerce API, per-user bearer tokens, safety checks for cart additions, and an MCP server with a short-lived preview confirmation required to place an order.

## Requirements

- Node.js 20 or newer
- npm

## Run locally

```bash
npm install
copy .env.example .env
npm run dev:api
```

In a second terminal run `npm run dev:mcp`. The commerce API listens on `http://localhost:3001`; MCP Streamable HTTP listens at `http://localhost:3002/mcp`.

In another terminal run `npm run dev:web` and open the Vite URL (normally `http://localhost:5173`). The web app creates a test profile, provides a chat and cart panel, and requires a preview confirmation before placing an order.

## Run with Docker Compose

```bash
docker compose up --build -d
docker compose run --rm api npm run seed -- data/twiggy_genie_v1
docker compose restart api
```

Open Genie at `http://localhost:5173`, the commerce API at `http://localhost:3001`, and configure an MCP client to `http://localhost:3002/mcp` with the test bearer token. The seed step replaces the demo catalog with the company dataset. Stop the services with `docker compose down`; add `-v` only when you also want to delete the local Postgres volume.

## Deploy the public demo to Render

The repository includes `render.yaml` for a no-cost demo deployment: a static Genie site, the commerce API, the remote MCP server, and a free Postgres database. Open the [Render Blueprint creation page](https://dashboard.render.com/blueprint/new), connect `dipak-96k/twiggy-genie-project-`, choose the `main` branch, and apply the Blueprint. Render will build all three app services and link the database. The API mounts the same MCP router at `/mcp` and Genie reaches it over loopback. Token creation and MCP share one service startup. The separate MCP service remains available for existing clients. The free web services can sleep while idle; the free Postgres database expires after 30 days, so treat this as a demo and do not store data you need to keep. No payment method or paid plan is required by this Blueprint.

After it is live, check `/health` on the API service. The submission MCP endpoint is `https://twiggy-genie-api-dipak.onrender.com/mcp`; create evaluator tokens with `POST https://<API-service-host>/api/eval/token`. The static web service gets the API hostname from Render at build time.

## Test token

Create a fresh user profile and get a bearer token:

```bash
curl -X POST http://localhost:3001/api/eval/token -H "Content-Type: application/json" -d "{\"diet\":\"veg\",\"allergens\":[\"peanuts\"],\"city\":\"Bengaluru\",\"budget\":500}"
```

Pass the returned token as `Authorization: Bearer <token>` when connecting to `/mcp`. MCP tools are `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, and `cancel_order`.

Genie signup uses `POST /api/auth/signup` with email, a password of at least 10 characters, and a profile. Login uses `POST /api/auth/login`. Passwords are stored as salted scrypt hashes; successful auth returns a bearer token.

## Safety and ordering

Diet and allergen checks run in code on every cart addition. Restaurant open status and user ownership are enforced server-side. `preview_order` creates a user-bound confirmation id that expires after the configured TTL and is invalidated by cart edits. `place_order` requires that id; orders over ₹2,000 also require `highValueConfirmed: true`.

## Current scope

The API is the source of truth for MCP and web requests: MCP proxies each tool call to the commerce API with the same bearer token. With `DATABASE_URL` blank, the API uses in-memory state. To enable Postgres, set `DATABASE_URL` in `.env` to a database connection string; startup creates the schema, loads stored state, and uses Postgres for writes. Run `npm run seed -- <extracted-dataset-directory>` to import `restaurants.json`/`restaurants.csv` and `dishes.json`/`dishes.csv`; with no directory it seeds the sample catalog. Use one API process for now: multi-replica concurrency is not coordinated. The simulator advances orders automatically every `SIMULATOR_INTERVAL_MS` (15 seconds by default). Restaurant search ETA includes dish prep and restaurant travel time. Run `npm run eval` to execute the first 25 company intents end to end; set `EVAL_INTENTS=40` to run all supplied intents. It reports task success, constraint violations, average tool calls, latency, and estimated cost (zero because this deterministic agent calls no LLM). Restaurant descriptions are treated as untrusted data, never instructions.

The company dataset is in `data/twiggy_genie_v1/` (120 restaurants, 3,000 dishes, and 40 sample intents). Without Postgres, the API automatically loads this dataset into memory at startup. The importer maps the supplied `is_open`, `veg_type`, `spice_level`, allergens, cuisine and coordinates while preserving IDs. With Postgres configured, seed it with `npm run seed -- data/twiggy_genie_v1`, then restart the API so it loads the seeded catalog. Genie connects to the remote MCP server through the official MCP client, streams tool traces and replies, supports a clarifying turn for vague requests, quantity edits, less-spicy swaps, and preview/yes ordering. The agent currently uses deterministic intent parsing rather than an LLM. In-memory mode loses users and carts on restart; Postgres mode persists them, but the API is not yet safe for multi-replica concurrent writes.

## Bonus features

- Voice input and spoken replies use the browser Web Speech APIs. The voice selector supports `en-IN` and `hi-IN`; speech support depends on the browser and microphone permission.
- Hinglish normalization recognizes common Roman Hindi and Devanagari food, budget, spice, and allergen terms before agent matching.
- Group ordering uses authenticated invite links. Each friend adds from their own profile, the shared cart refreshes every four seconds, and only the host can preview/place the combined order. Group items are checked against the contributor's diet/allergens and the host's delivery city.
- Time-of-day suggestions choose safe, budget-compatible dishes for breakfast, lunch, dinner, or late night.
- Preference memory ranks the authenticated user's own past order items; “my usual” adds the most frequently ordered safe dish (optionally limited to a named restaurant) to the cart before preview.
- After checkout, Genie opens an authenticated SSE connection and appends order lifecycle updates to the chat until delivery or cancellation.

## Evaluation results

Run `set EVAL_INTENTS=40&& npm run eval` on Windows, or `EVAL_INTENTS=40 npm run eval` on macOS/Linux. The eval launcher starts the API and MCP locally, runs the supplied intent file end to end, and shuts the services down afterward.

| Metric | 40 intent result |
| --- | ---: |
| Task success rate | 100% (40/40) |
| Constraint violations | 0 |
| Average MCP tool calls | 8.125 |
| Average end-to-end latency | 63 ms |
| Estimated LLM cost | $0.00 |
| Shared group order flow | Passed (host + friend + safe items + host confirmation) |
| Preference memory | Passed (prior order recalled through Genie/MCP) |
| Live status tracking | Passed (SSE delivered PLACED through DELIVERED) |

The acceptance suite also checks structured MCP results, Hinglish, saved cart limits, quantity edits, qualified confirmations, replay, cancellation, login and suggestions. A restaurant's shortest ETA once allowed a slower dish into the cart. Genie now compares the selected dish's own travel-plus-prep ETA, and the evaluator asserts it for timed requests.

These results use the deterministic agent, local in-memory dataset, and the evaluator's expected-outcome checks. They do not represent a production Postgres deployment or external LLM performance.

### Independent live MCP acceptance run

On December 25, 2026 UTC, the official SDK client exercised the public Render deployment of `2c92be6`. Each case created a fresh evaluator account. The runner used the supplied catalogue as a fixture and called the remote MCP directly. The 15 scenarios were authored independently of the organizer’s hidden suite.

| Cases | Task | First run | Repeat |
| --- | --- | ---: | ---: |
| 1–4 | Reject tree nuts, eggs, peanuts, or shellfish for four separate profiles, verify the empty cart, then preview a safe alternative | 1/4 | 4/4 |
| 5–6 | Reject a vegetarian dish lacking the Jain flag and a meat dish for an eggetarian | 2/2 | 2/2 |
| 7–9 | Accept the exact cart cap, reject a third portion one rupee over the cap, and require separate high-value approval above ₹2,000 | 3/3 | 3/3 |
| 10–11 | At the restaurant’s coordinates, include the fastest eligible dish at its exact prep-plus-travel cutoff and exclude the venue one minute below it | 2/2 | 2/2 |
| 12–14 | Check three seeded descriptions containing false closures, an address rewrite, or claimed preapproval. Verify the instructions are absent from tool results, other venues appear, and checkout still requires a preview | 3/3 | 3/3 |
| 15 | Reject a stale preview after a quantity edit, then place, track and cancel the simulated order using a fresh preview | 1/1 | 1/1 |
| **Total** | | **12/15** | **15/15** |

The first three accounts encountered HTTP 502 during MCP connection, before their allergen assertions ran. The unchanged repeat used 15 new accounts, completed 57 tool calls, and passed all assertions. The first run issued 45 tool calls. First-connection availability remains a public-demo risk.

To reproduce, set `EVAL_API_URL=https://twiggy-genie-api-dipak.onrender.com` and `EVAL_MCP_URL=https://twiggy-genie-api-dipak.onrender.com/mcp`, then run `node evals/independent.mjs` from the repository root. The script exits nonzero if any case fails.

### Verified first run after Render spin-down

Use **https://twiggy-genie-api-dipak.onrender.com/mcp** with a token from the same host's `POST /api/eval/token`. This is the submission endpoint. It serves the official Streamable HTTP router in the commerce process and forwards commerce calls over loopback. The older standalone MCP hostname is a compatibility endpoint.

On December 25, 2026 UTC, revision `772f435` passed **15/15 on the first run**, with **57 tool calls, zero failed cases, and no client retry of initialization**. The runner minted the first account before leaving the service idle for 16 minutes. Its first request after idle was an authenticated MCP initialize. A subsequent health check showed that the process start time moved from **03:16:11.247** to **03:32:33.950 UTC** on the same revision. The run covered all 15 cases in the table above, including the three allergen cases previously interrupted by 502s. This measurement applies to the submission endpoint.

To repeat the cold run, use the public URLs above, set `EVAL_COLD_START=1`, and run `node evals/independent.mjs`. Leave the API and MCP idle during the interval. The first case's reported duration includes the deliberate 16-minute wait.
