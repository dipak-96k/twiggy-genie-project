# Twiggy Genie

Order food in chat from 120 restaurants across six cities. Genie shows each tool call and the cart total, then waits for confirmation before placing a simulated order. Try “something spicy under ₹300, no peanuts” or “make it two.”

[Open Genie](https://twiggy-genie-web-dipak.onrender.com/) · [Connect to MCP](https://twiggy-genie-api-dipak.onrender.com/mcp) · [Architecture](docs/ARCHITECTURE.md)

## Test token

Run this in Bash to create a fresh vegetarian profile with a peanut allergy and a ₹500 budget.

```bash
curl -sS -X POST https://twiggy-genie-api-dipak.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanuts"],"city":"Bengaluru","budget":500}'
```

The response is `{"token":"..."}`. In MCP Inspector, choose **Streamable HTTP**, use the MCP URL above, and set `Authorization: Bearer <token>`. Call `view_cart` to see the new user's empty cart. Each tool call uses the same bearer token.

## Run locally

With Node.js 20+ and npm, run `npm ci` from the repository root. Start `npm run dev:api` and `npm run dev:web` in separate terminals. With the default settings, Genie loads the supplied catalogue into memory. Open [the local app](http://localhost:5173). The API and MCP share port 3001. To test locally, use the token command above with `http://localhost:3001` as the host and connect to `http://localhost:3001/mcp`.

For Postgres, run `docker compose up --build -d` instead. If you use the standalone MCP URL from [.env.example](.env.example) outside Docker, also start `npm run dev:mcp`. The hosted demo uses the [Render Blueprint](render.yaml).

## Evaluation results

| Recorded run | Result |
| --- | --- |
| 40 supplied intents, local | 40/40 passed, 0 counted violations, 8.125 tool calls and 63 ms per intent on average, $0 model cost |
| 15 independent MCP cases, original deployment | 12/15 on first connection, 15/15 on repeat. Three connections returned HTTP 502 before the allergen checks ran. |
| 15 independent MCP cases, shared endpoint | 15/15 on the first run after 16 minutes idle, 57 tool calls. A new process handled the first connection on revision `772f435`. |

The independent cases cover allergens, diet, cart budgets, dish ETA, injected catalogue descriptions and checkout confirmations. Group checkout, preference memory and live tracking also passed their integration checks.

Run the supplied suite with `EVAL_INTENTS=40 npm run eval` in Bash. The runner starts its own local services. To reproduce the independent cold-start run, leave the live service idle while this command runs:

```bash
EVAL_API_URL=https://twiggy-genie-api-dipak.onrender.com \
EVAL_MCP_URL=https://twiggy-genie-api-dipak.onrender.com/mcp \
EVAL_COLD_START=1 node evals/independent.mjs
```
