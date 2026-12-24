import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const api = process.env.EVAL_API_URL ?? "http://localhost:3101";
const profile = { diet: "veg", city: "Bengaluru", budget: 800, allergens: ["peanuts"] };
const post = (path: string, token: string, body: unknown) => fetch(api + path, {
  method: "POST", headers: { "Content-Type": "application/json", Authorization: "Bearer " + token }, body: JSON.stringify(body)
});
const signup = { ...profile, email: "eval-" + crypto.randomUUID() + "@example.invalid", password: crypto.randomUUID() };
assert.equal((await post("/api/auth/signup", "", signup)).status, 201);
const login = await post("/api/auth/login", "", signup);
assert.equal(login.status, 200);
const { token } = await login.json();
const { token: other } = await (await post("/api/eval/token", "", profile)).json();
const client = new Client({ name: "twiggy-acceptance", version: "1" });
await client.connect(new StreamableHTTPClientTransport(new URL(process.env.EVAL_MCP_URL ?? process.env.MCP_SERVER_URL!), { requestInit: { headers: { Authorization: "Bearer " + token } } }));
async function call(name: string, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.ok(!result.isError, name + " failed");
  return result.structuredContent as Record<string, any>;
}
async function chat(text: string, confirmationId?: string, suggestionId?: string) {
  const frames = await (await post("/api/agent/chat", token, { text, confirmationId, suggestionId })).text();
  const reply = frames.split("\n\n").find(frame => frame.startsWith("event: reply\n"));
  assert.ok(reply);
  return JSON.parse(reply.split("\ndata: ")[1]);
}
try {
  for (const tool of (await client.listTools()).tools) assert.ok(tool.outputSchema?.properties && !("json" in tool.outputSchema.properties), tool.name);
  const { restaurants } = await call("search_restaurants");
  const menu = await call("get_menu", { restaurantId: restaurants[0].id });
  assert.ok(menu.items.every((item: any) => Number.isFinite(item.etaMinutes)));
  const stopped = await chat("actually, cancel that");
  assert.ok(stopped.cancelled);
  assert.equal((await call("view_cart")).items.length, 0);
  const offered = await (await fetch(api + "/api/suggestions", { headers: { Authorization: "Bearer " + token } })).json();
  const suggestion = offered.suggestions.at(-1);
  const picked = await chat("Add " + suggestion.name, undefined, suggestion.id);
  const chosen = await call("preview_order");
  assert.equal(chosen.items[0].dishId, suggestion.id);
  assert.equal(chosen.total, suggestion.price);
  assert.ok((await chat("cancel that", picked.confirmationId)).cancelled);
  assert.equal((await post("/api/orders", token, { confirmationId: picked.confirmationId })).status, 409);
  await call("remove_from_cart", { dishId: suggestion.id });
  const first = await chat("mujhe masaledar shakahari 300 rupaye se kam bina moongfali");
  assert.ok(first.confirmationId);
  const before = await call("preview_order");
  assert.ok(before.total <= 300 && before.items[0].dish.spice >= 3);
  await chat("preview cart");
  assert.equal((await call("preview_order")).total, before.total);
  const edited = await chat("make it two");
  const after = await call("preview_order");
  if (before.total * 2 <= 300) {
    assert.ok(edited.confirmationId);
    assert.equal(after.items[0].quantity, 2);
  } else {
    assert.match(edited.text, /budget/);
    assert.equal(after.total, before.total);
  }
  assert.ok((await chat("yes, but change the quantity first", after.confirmationId)).needsClarification);
  assert.equal((await post("/api/orders", other, { confirmationId: after.confirmationId })).status, 409);
  assert.equal((await post("/api/orders", token, {})).status, 409);
  await call("remove_from_cart", { dishId: after.items[0].dishId });
  assert.equal((await post("/api/orders", token, { confirmationId: after.confirmationId })).status, 409);
  const item = menu.items.find((d: any) => ["veg","jain"].includes(d.diet) && !d.allergens.some((a: string) => /^peanuts?$/.test(a)));
  await call("add_to_cart", { dishId: item.id, maxTotal: 3000 });
  assert.ok((await chat("make it two")).confirmationId);
  const preview = await call("preview_order");
  assert.equal(preview.items[0].quantity, 2);
  const order = await call("place_order", { confirmationId: preview.confirmationId, budgetConfirmed: true });
  assert.equal((await call("track_order", { orderId: order.id })).status, "PLACED");
  assert.equal((await call("cancel_order", { orderId: order.id })).status, "CANCELLED");
  assert.ok((await client.callTool({name:"place_order",arguments:{confirmationId:preview.confirmationId}})).isError);
  if (new URL(api).hostname === "127.0.0.1") assert.equal((await post("/api/simulator/tick", "", {})).status, 404);
  const { readFile } = await import("node:fs/promises");
  const catalog = async (name: string) => JSON.parse(await readFile("data/twiggy_genie_v1/" + name + ".json", "utf8"));
  const venues = await catalog("restaurants");
  const all = await catalog("dishes");
  const local = all.filter((d: any) => venues.some((r: any) => r.id === d.restaurant_id && r.is_open && r.city === profile.city) && d.veg_type === "veg" && !d.allergens.includes("peanut"));
  const foreign = all.find((d: any) => venues.some((r: any) => r.id === d.restaurant_id && r.is_open && r.city !== profile.city) && d.veg_type === "veg");
  assert.equal((await post("/api/cart/items", token, { dishId: foreign.id })).status, 409);
  const paneer = local.find((d: any) => /paneer/i.test(d.name) && d.spice_level >= 3);
  const side = local.find((d: any) => !/paneer/i.test(d.name) && d.spice_level >= paneer.spice_level);
  await call("add_to_cart", {dishId: side.id});
  await call("add_to_cart", {dishId: paneer.id});
  assert.ok((await chat("swap the paneer for something less spicy")).confirmationId);
  const swapped = await call("preview_order");
  assert.ok(swapped.items.some((i: any) => i.dishId === side.id));
  assert.ok(!swapped.items.some((i: any) => i.dishId === paneer.id));
  assert.ok(swapped.items.some((i: any) => i.dish.spice < paneer.spice_level));
  const suggestions = await (await fetch(api + "/api/suggestions", { headers: { Authorization: "Bearer " + token } })).json();
  assert.ok(suggestions.period && suggestions.suggestions.length);
  assert.ok(suggestions.suggestions.every((d: any) => restaurants.some((r: any) => r.id === d.restaurantId)));
  console.log("Passed authenticated MCP checkout, confirmation, cart edit, Hinglish, suggestions and cancellation regressions.");
} finally { await client.close(); }
