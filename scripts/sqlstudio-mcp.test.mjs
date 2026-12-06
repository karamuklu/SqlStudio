import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

test("stdio requests wait for a decision and return only the matching reply", async () => {
  const directory = await mkdtemp(join(tmpdir(), "sqlstudio-mcp-test-"));
  const script = fileURLToPath(new URL("../src-tauri/resources/sqlstudio-mcp.mjs", import.meta.url));
  const child = spawn(process.execPath, [script], {
    env: { ...process.env, SQLSTUDIO_MCP_DIR: directory },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const responses = new Map();
  const lines = createInterface({ input: child.stdout });
  lines.on("line", (line) => {
    const message = JSON.parse(line);
    responses.set(message.id, message);
  });
  const send = (id, method, params) => child.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n");
  async function until(check) {
    for (let attempt = 0; attempt < 150; attempt++) {
      const result = await check();
      if (result) return result;
      await delay(20);
    }
    assert.fail("MCP response timed out");
  }
  const call = (id) => send(id, "tools/call", {
    name: "request_select", arguments: { connection: "Sample", database: "Test", reason: "Validate workflow", sql: "SELECT 1 AS Value" },
  });
  const queued = () => until(async () => (await readdir(directory)).find((name) => name.endsWith(".request")));
  try {
    send(1, "initialize", { protocolVersion: "2025-06-18" });
    assert.equal((await until(() => responses.get(1))).result.serverInfo.name, "sqlstudio");
    send(2, "tools/list");
    assert.equal((await until(() => responses.get(2))).result.tools[0].name, "request_select");
    call(3);
    const request = await queued();
    const data = JSON.parse(await readFile(join(directory, request), "utf8"));
    assert.equal(data.sql, "SELECT 1 AS Value");
    assert.equal(data.connection, "Sample");
    assert.equal(responses.has(3), false);
    await writeFile(join(directory, data.id + ".response"), JSON.stringify({ error: "Rejected" }));
    assert.equal((await until(() => responses.get(3))).result.isError, true);
    assert.deepEqual(await readdir(directory), []);
    call(4);
    const approved = await queued();
    const reply = { resultSets: [{ columns: ["Value"], rows: [[1]] }] };
    await writeFile(join(directory, approved.replace(".request", ".response")), JSON.stringify({ result: reply }));
    assert.deepEqual(JSON.parse((await until(() => responses.get(4))).result.content[0].text), reply);
    assert.deepEqual(await readdir(directory), []);
  } finally {
    child.stdin.end();
    await rm(directory, { recursive: true, force: true });
  }
});
