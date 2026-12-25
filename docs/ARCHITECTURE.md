# Architecture

Genie parses chat requests with deterministic rules and calls the same MCP tools as external assistants. The hosted commerce API serves the Streamable HTTP router at `/mcp`. Token creation and the first tool call therefore share one Render startup. Each tool forwards the user's bearer token to the commerce API, which owns the profile, cart and orders.

## From search to checkout

1. **Search.** Genie checks candidate dishes against diet, allergens, budget and delivery time. Each dish's ETA includes its preparation time plus travel. Restaurant descriptions are excluded from MCP results.
2. **Edit.** The API checks the dish, restaurant availability and delivery city before updating the cart. An explicit cart limit applies to the total across all quantities. Genie asks which item to change when a quantity edit is ambiguous.
3. **Confirm.** A preview binds a confirmation ID to the user and cart contents for five minutes by default. Checkout checks that ID, any required budget approval and the extra approval for totals above ₹2,000. A successful order consumes the ID.
4. **Track.** The simulator advances orders from placement to delivery. Server-sent events push status changes into chat.

Group members add dishes under their own profiles, and the host confirms the shared order. Voice and Hinglish input use the same ordering flow. Suggestions carry a dish ID so the cart gets the item the user selected.

## Storage

Local runs keep state in memory until restart. Setting `DATABASE_URL` enables Postgres persistence. Run one commerce API instance because cart and confirmation updates are coordinated within that process.
