# Architecture

```text
MCP client ── bearer token ──> MCP Streamable HTTP ──┐
                                                     ├─> shared domain store and safety rules
Web / eval client ── bearer token ──> Commerce API ──┘
```

The commerce API is the authority for user tokens, profiles, cart/order state, and safety checks. The MCP server validates the bearer token against the API and proxies each tool call to the API using that same token, so an MCP client and the web app reach the same API process and state. Every operation derives its user from the bearer token; the model cannot provide a user id. Restaurant descriptions are data only. `add_to_cart` enforces allergen, diet, and restaurant-open checks before writing. `preview_order` binds a short-lived confirmation id to the authenticated user and exact cart contents. `place_order` validates the id, expiry, and cart hash, then consumes it.

With `DATABASE_URL` configured, the API loads the Postgres state at startup and writes state changes to Postgres. Without it, the API uses the in-memory maps. The current adapter is designed for a single API process; multi-replica write coordination and row-level transactional cart/order operations still need production hardening.
