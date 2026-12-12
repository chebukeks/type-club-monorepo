import assert from "node:assert/strict";
import { win32 } from "node:path";
import { it } from "node:test";
import { getMcpSetup } from "../mcpSetup";

const endpoint = "https://example.com/api/mcp";

it("shows native Windows and Unix paths for user MCP configurations", () => {
  const expectedPaths = {
    codex: ".codex/config.toml",
    cursor: ".cursor/mcp.json",
    claudeCode: ".claude.json",
    opencode: ".config/opencode/opencode.json",
    vscode: ".copilot/mcp-config.json",
    windsurf: ".codeium/windsurf/mcp_config.json",
    antigravity: ".gemini/config/mcp_config.json",
  } as const;

  for (const [client, path] of Object.entries(expectedPaths)) {
    const setup = getMcpSetup(client as keyof typeof expectedPaths, endpoint);
    assert.equal(setup.kind, "file");
    assert.deepEqual(setup.paths, {
      windows: win32.join("%USERPROFILE%", path),
      unix: `~/${path}`,
    });
  }
});

it("uses the OpenCode MCP structure for the selected major version", () => {
  const server = {
    type: "remote",
    url: endpoint,
    headers: { Authorization: "Bearer YOUR_TYPECLUB_API_KEY" },
    oauth: false,
  };
  assert.deepEqual(JSON.parse(getMcpSetup("opencode", endpoint, { openCodeVersion: "v1" }).config), {
    mcp: { "type-club": server },
  });
  assert.deepEqual(JSON.parse(getMcpSetup("opencode", endpoint).config), {
    mcp: { servers: { "type-club": server } },
  });
});

it("uses the key mechanism supported by each VS Code configuration", () => {
  const copilot = getMcpSetup("vscode", endpoint);
  assert.equal(copilot.kind, "file");
  assert.equal(copilot.keyMethod, "env");
  assert.equal(
    JSON.parse(copilot.config).mcpServers["type-club"].headers.Authorization,
    "Bearer ${TYPECLUB_API_KEY}",
  );
  const editor = getMcpSetup("vscode", endpoint, { vscodeMode: "editor" });
  assert.equal(editor.kind, "file");
  assert.equal(editor.paths, undefined);
  assert.equal(editor.keyMethod, "prompt");
  const config = JSON.parse(editor.config);
  assert.equal(config.inputs[0].password, true);
  assert.equal(config.servers["type-club"].headers.Authorization, "Bearer ${input:typeclub-api-key}");
});
