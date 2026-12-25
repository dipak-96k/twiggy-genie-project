import "dotenv/config";
import express from "express";
import { mcpRouter } from "./router.js";

const app = express();
app.use(express.json());
app.get("/health", (_req, res) => res.json({ ok: true }));
app.use(mcpRouter(process.env.COMMERCE_API_URL ?? "http://localhost:3001"));
const port = Number(process.env.PORT ?? process.env.MCP_PORT ?? 3002);
if (process.env.NODE_ENV !== "test") app.listen(port, () => console.log("MCP listening on", port));
