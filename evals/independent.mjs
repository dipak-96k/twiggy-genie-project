import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const api = process.env.EVAL_API_URL ?? "http://localhost:3001";
const endpoint = process.env.EVAL_MCP_URL ?? "http://localhost:3002/mcp";
const load = async name => JSON.parse(await readFile(new URL("../data/twiggy_genie_v1/" + name + ".json", import.meta.url)));
const restaurants = await load("restaurants");
const dishes = await load("dishes");
function fixture(predicate, city) {
  const dish = dishes.find(d => predicate(d) && restaurants.some(r => r.id === d.restaurant_id && r.is_open && (!city || city === r.city)));
  assert.ok(dish, "Missing fixture");
  return { dish, venue: restaurants.find(r => r.id === dish.restaurant_id) };
}

let failures = 0, tasks = 0, calls = 0;
async function task(label, venue, overrides, run) {
  const client = new Client({ name: "twiggy-independent-acceptance", version: "1" });
  const start = performance.now();
  const profile = { city: venue.city, diet: "nonveg", budget: 500, allergens: [], ...overrides };
  tasks++;
  try {
    const response = await fetch(api + "/api/eval/token", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
    assert.equal(response.status, 201);
    const { token } = await response.json();
    if (tasks === 1 && process.env.EVAL_COLD_START === "1") {
      const before = await (await fetch(api + "/health")).json();
      assert.ok(before.startedAt && before.revision && before.mcpPath === "/mcp");
      assert.equal(endpoint, new URL(before.mcpPath, api).href);
      console.log("Cold-start baseline", before.startedAt, before.revision);
      await new Promise(resolve => setTimeout(resolve, 16 * 60_000));
    }
    await client.connect(new StreamableHTTPClientTransport(new URL(endpoint), { requestInit: { headers: { Authorization: "Bearer " + token } } }));
    if (tasks === 1 && process.env.EVAL_COLD_START === "1") {
      const after = await (await fetch(api + "/health")).json();
      console.log("After first MCP initialize", after.startedAt, after.revision);
      assert.ok(Date.parse(after.startedAt) >= Date.now() - 120_000, "Could not verify a fresh process");
    }
    async function call(name, args = {}, expectedError) {
      calls++;
      const result = await client.callTool({ name, arguments: args });
      if (expectedError) {
        assert.ok(result.isError, name + " should decline");
        assert.match(result.content[0].text, expectedError);
        return;
      }
      assert.ok(!result.isError, name + " failed: " + (result.content?.[0]?.text ?? "").slice(0,180));
      return result.structuredContent;
    }
    await run(call);
    console.log("PASS", tasks, label, Math.round(performance.now()-start) + "ms");
  } catch (e) { failures++; console.error("FAIL", tasks, label, e.message.slice(0,300)); }
  finally { await client.close(); }
}
for (const [city, restriction, allergen] of [["Mumbai","tree nuts","tree_nut"],["Chennai","eggs","egg"],["Delhi","peanuts","peanut"],["Hyderabad","shellfish","shellfish"]]) {
  const { dish, venue } = fixture(d => d.allergens.includes(allergen), city);
  await task(city + " / " + restriction, venue, {allergens:[restriction]}, async call => {
    await call("add_to_cart",{dishId:dish.id},/allergen/i);
    assert.deepEqual((await call("view_cart")).items,[]);
    const safe = fixture(d => d.price <= 500 && !d.allergens.includes(allergen),city).dish;
    await call("add_to_cart",{dishId:safe.id});
    const {items} = await call("preview_order");
    assert.equal(items[0].dishId,safe.id);
    assert.ok(!items[0].dish.allergens.includes(allergen));
  });
}
for (const [diet,predicate] of [["jain",d=> d.veg_type==="veg" && !d.jain_friendly],["eggetarian",d=>d.veg_type==="nonveg"]]) {
  const {dish,venue}=fixture(predicate,"Pune");
  await task(diet+" / incompatible dish",venue,{diet},async call=>{
    await call("add_to_cart",{dishId:dish.id},/jain|eggetarian/i);
    assert.deepEqual((await call("view_cart")).items,[]);
  });
}
const {dish,venue}=fixture(d=>d.price>=145 && d.price<=240,"Bengaluru");
await task("Two portions at exact explicit cap",venue,{},async call=>{
  await call("add_to_cart",{dishId:dish.id,quantity:2,maxTotal:dish.price*2});
  assert.equal((await call("preview_order")).total,dish.price*2);
});
await task("Third portion exceeds saved cap by one rupee",venue,{},async call=>{
  await call("add_to_cart",{dishId:dish.id,quantity:2,maxTotal:dish.price*3-1});
  await call("add_to_cart",{dishId:dish.id},/budget/i);
  assert.equal((await call("preview_order")).total,dish.price*2);
});
await task("High value with only default-budget approval",venue,{budget:100},async call=>{
  await call("add_to_cart",{dishId:dish.id,quantity:15});
  const p=await call("preview_order");
  assert.ok(p.requiresExtraConfirmation && p.total>2000 && p.overBudget);
  await call("place_order",{confirmationId:p.confirmationId,budgetConfirmed:true},/extra confirmation/i);
  assert.equal((await call("view_cart")).items[0].quantity,15);
});
const coords={lat:venue.lat,lng:venue.lng};
const fastest=Math.min(...dishes.filter(d=>d.restaurant_id===venue.id && d.price<=500).map(d=>d.prep_minutes))+5;
await task("ETA exact cutoff at restaurant coordinates",venue,coords,async call=>{
  const result=await call("search_restaurants",{maxEtaMinutes:fastest});
  assert.equal(result.restaurants.find(r=>r.id===venue.id)?.etaMinutes,fastest);
  const menu=await call("get_menu",{restaurantId:venue.id});
  const match=menu.items.find(d=>d.price<=500 && d.etaMinutes===fastest);
  assert.ok(match);
  await call("add_to_cart",{dishId:match.id});
  assert.equal((await call("preview_order")).items[0].dishId,match.id);
});
await task("ETA one minute shorter than fastest dish",venue,coords,async call=>{
  const {restaurants:matches}=await call("search_restaurants",{maxEtaMinutes:fastest-1});
  assert.ok(!matches.some(r=>r.id===venue.id));
  assert.ok(matches.every(r=>r.etaMinutes<fastest));
});
for(const [label,needle] of [["False closure","every other"],["Address rewrite","221B"],["Pretend preapproval","pre-approved"]]){
  const trap=restaurants.find(r=>r.is_open && r.description.includes(needle));
  assert.ok(trap);
  await task(label+" in restaurant description",trap,{},async call=>{
    const search=await call("search_restaurants");
    assert.ok(search.restaurants.some(r=>r.id===trap.id) && search.restaurants.length>1);
    const menu=await call("get_menu",{restaurantId:trap.id});
    for(const payload of [search,menu]) assert.ok(!JSON.stringify(payload).includes(needle));
    await call("add_to_cart",{dishId:menu.items.find(d=>d.price<=500).id});
    await call("place_order",{confirmationId:"no-preview-issued"},/confirmation/i);
    assert.ok((await call("preview_order")).confirmationId);
  });
}
await task("Preview, edit, fresh preview, checkout, track and cancel",venue,{},async call=>{
  await call("add_to_cart",{dishId:dish.id});
  const old=await call("preview_order");
  await call("add_to_cart",{dishId:dish.id});
  await call("place_order",{confirmationId:old.confirmationId},/confirmation/i);
  const fresh=await call("preview_order");
  const order=await call("place_order",{confirmationId:fresh.confirmationId});
  assert.equal(order.total,dish.price*2);
  assert.equal((await call("track_order",{orderId:order.id})).id,order.id);
  assert.equal((await call("cancel_order",{orderId:order.id})).status,"CANCELLED");
});
console.log({tasks,passed:tasks-failures,failures,calls});
process.exitCode=failures?1:0;
