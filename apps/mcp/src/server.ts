import "dotenv/config";
import express from "express";
import { createServer } from "node:http";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

const app = express(); app.use(express.json());
const apiUrl = process.env.COMMERCE_API_URL ?? "http://localhost:3001";
function makeServer(token: string) {
  const server = new McpServer({ name: "twiggy-genie", version: "0.1.0" });
  async function api(path: string, method = "GET", body?: unknown) {
    const response = await fetch(`${apiUrl}${path}`, { method, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    const data = await response.json(); if (!response.ok) throw new Error(typeof data.error === "string" ? data.error : JSON.stringify(data.error ?? data)); return data;
  }
  const outputSchema = z.object({ json: z.string() });
  function output(value: unknown) { const json = JSON.stringify(value); return { structuredContent: { json }, content: [{ type: "text" as const, text: json }] }; }
  server.registerTool("search_restaurants", { description: "Search open restaurants and compatible dishes for the authenticated user", inputSchema: { cuisine: z.string().optional(), maxPrice: z.number().optional(), minRating: z.number().optional(), maxEtaMinutes: z.number().optional() }, outputSchema }, async input => output(await api(`/api/restaurants?${new URLSearchParams({ ...(input.cuisine ? { cuisine: input.cuisine } : {}), ...(input.maxPrice === undefined ? {} : { maxPrice: String(input.maxPrice) }), ...(input.minRating === undefined ? {} : { minRating: String(input.minRating) }), ...(input.maxEtaMinutes === undefined ? {} : { maxEta: String(input.maxEtaMinutes) }) })}`)));
  server.registerTool("get_menu", { description: "Get a restaurant menu with structured safety metadata", inputSchema: { restaurantId: z.string() }, outputSchema }, async ({ restaurantId }) => output(await api(`/api/restaurants/${encodeURIComponent(restaurantId)}/menu`)));
  server.registerTool("add_to_cart", { description: "Add a diet and allergen checked dish to the authenticated user's cart", inputSchema: { dishId: z.string(), quantity: z.number().int().min(1).max(20).default(1) }, outputSchema }, async input => output(await api("/api/cart/items", "POST", input)));
  server.registerTool("remove_from_cart", { description: "Remove a dish from the authenticated user's cart", inputSchema: { dishId: z.string() }, outputSchema }, async ({ dishId }) => output(await api(`/api/cart/items/${encodeURIComponent(dishId)}`, "DELETE")));
  server.registerTool("view_cart", { description: "View the authenticated user's cart", inputSchema: {}, outputSchema }, async () => output(await api("/api/cart")));
  server.registerTool("preview_order", { description: "Create a short-lived confirmation id for the current cart", inputSchema: {}, outputSchema }, async () => output(await api("/api/orders/preview", "POST", {})));
  server.registerTool("place_order", { description: "Place an order using an unexpired preview confirmation id", inputSchema: { confirmationId: z.string(), highValueConfirmed: z.boolean().default(false) }, outputSchema }, async input => output(await api("/api/orders", "POST", input)));
  server.registerTool("track_order", { description: "Track an order belonging to the authenticated user", inputSchema: { orderId: z.string() }, outputSchema }, async ({ orderId }) => output(await api(`/api/orders/${encodeURIComponent(orderId)}`)));
  server.registerTool("cancel_order", { description: "Cancel an order that has not gone out for delivery", inputSchema: { orderId: z.string() }, outputSchema }, async ({ orderId }) => output(await api(`/api/orders/${encodeURIComponent(orderId)}/cancel`, "POST", {})));
  return server;
}
app.post("/mcp", async (req, res) => {
  const token = (req.headers.authorization ?? "").replace(/^Bearer\s+/i, "");
  try { const check = await fetch(`${apiUrl}/api/profile`, { headers: { Authorization: `Bearer ${token}` } }); if (!check.ok) return res.status(401).json({ error: "Invalid bearer token" }); } catch { return res.status(503).json({ error: "Commerce API unavailable" }); }
  const server = makeServer(token); const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => { void transport.close(); void server.close(); });
  try { await server.connect(transport); await transport.handleRequest(req, res, req.body); }
  catch (e) { if (!res.headersSent) res.status(500).json({ error: String(e) }); }
});
const httpServer = createServer(app); const port = Number(process.env.MCP_PORT ?? 3002); if (process.env.NODE_ENV !== "test") httpServer.listen(port, () => console.log(`MCP server listening on ${port}/mcp; commerce API: ${apiUrl}`));
