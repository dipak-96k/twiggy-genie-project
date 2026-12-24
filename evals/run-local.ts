import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const apiPort = "3101", mcpPort = "3102";
const externalApi = process.env.EVAL_API_URL;
const env = { ...process.env, API_PORT: apiPort, MCP_PORT: mcpPort, SIMULATOR_INTERVAL_MS: process.env.SIMULATOR_INTERVAL_MS ?? "300", COMMERCE_API_URL: `http://127.0.0.1:${apiPort}`, MCP_SERVER_URL: `http://127.0.0.1:${mcpPort}/mcp`, EVAL_API_URL: externalApi ?? `http://127.0.0.1:${apiPort}` };
const cli = fileURLToPath(new URL("../node_modules/tsx/dist/cli.mjs", import.meta.url));
const children: ReturnType<typeof spawn>[] = [];
async function ready(url: string, accept: (status: number) => boolean) { const until = Date.now() + 20_000; while (Date.now() < until) { try { const response = await fetch(url); if (accept(response.status)) return; } catch {} await new Promise(resolve => setTimeout(resolve, 250)); } throw new Error(`Service not ready: ${url}`); }
try {
  if (!externalApi) {
    const api = spawn(process.execPath, [cli, "apps/api/src/server.ts"], { env, stdio: "inherit", cwd: process.cwd() }); children.push(api);
    await ready(`http://127.0.0.1:${apiPort}/health`, status => status === 200);
    const mcp = spawn(process.execPath, [cli, "apps/mcp/src/server.ts"], { env, stdio: "inherit", cwd: process.cwd() }); children.push(mcp);
    await ready(`http://127.0.0.1:${mcpPort}/mcp`, status => status === 401 || status === 400 || status === 404 || status === 405);
  }
  const evalProcess = spawn(process.execPath, [cli, "evals/run.ts"], { env, stdio: "inherit", cwd: process.cwd() });
  const code = await new Promise<number>(resolve => evalProcess.on("exit", value => resolve(value ?? 1)));
  process.exitCode = code;
} catch (error) { console.error(error); process.exitCode = 1; }
finally { for (const child of children) child.kill(); }
