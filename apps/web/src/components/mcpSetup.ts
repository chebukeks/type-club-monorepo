import type { TranslationKey } from "@type-club/editor";

const KEY_PLACEHOLDER = "YOUR_TYPECLUB_API_KEY";

export const mcpClients = {
  cursor: "Cursor",
  claudeCode: "Claude Code",
  codex: "Codex",
  opencode: "OpenCode",
  vscode: "VS Code",
  windsurf: "Windsurf",
  chatgpt: "ChatGPT",
  claude: "Claude",
  openwebui: "Open WebUI",
  antigravity: "Antigravity",
  other: "",
};

export type McpClient = keyof typeof mcpClients;

interface ConfigLocation {
  homePath?: string;
  instructions?: TranslationKey;
}

interface McpSetupOptions {
  token?: string;
  openCodeVersion?: "v1" | "v2";
  vscodeMode?: "copilot" | "editor";
}

const locations: Partial<Record<McpClient, ConfigLocation>> = {
  cursor: { homePath: ".cursor/mcp.json" },
  claudeCode: { homePath: ".claude.json" },
  codex: { homePath: ".codex/config.toml", instructions: "settings.mcp.codexConfig" },
  opencode: { homePath: ".config/opencode/opencode.json", instructions: "settings.mcp.openCodeConfig" },
  windsurf: { homePath: ".codeium/windsurf/mcp_config.json", instructions: "settings.mcp.windsurfConfig" },
  antigravity: { homePath: ".gemini/config/mcp_config.json", instructions: "settings.mcp.antigravityConfig" },
};

const connectors: Partial<Record<McpClient, TranslationKey>> = {
  chatgpt: "settings.mcp.chatgptSetup",
  claude: "settings.mcp.claudeSetup",
  openwebui: "settings.mcp.openwebuiSetup",
  other: "settings.mcp.genericSetup",
};

export function getMcpSetup(
  client: McpClient,
  url: string,
  { token = KEY_PLACEHOLDER, openCodeVersion = "v2", vscodeMode = "copilot" }: McpSetupOptions = {},
) {
  const headers = { Authorization: `Bearer ${token}` };
  const withServer = (entry: Record<string, unknown>) =>
    JSON.stringify({ mcpServers: { "type-club": entry } }, null, 2);
  const connectorInstructions = connectors[client];
  if (connectorInstructions) {
    const config = client === "chatgpt" ? `${url}?api_key=${encodeURIComponent(token)}` : url;
    return { kind: "connector", config, instructions: connectorInstructions } as const;
  }

  const vscodeEditor = client === "vscode" && vscodeMode === "editor";
  const location: ConfigLocation | undefined = client === "vscode"
    ? vscodeEditor
      ? { instructions: "settings.mcp.vscodeEditorConfig" }
      : { homePath: ".copilot/mcp-config.json", instructions: "settings.mcp.vscodeCopilotConfig" }
    : locations[client];
  const paths = location?.homePath ? {
    windows: `%USERPROFILE%\\${location.homePath.replace(/\//g, "\\")}`,
    unix: `~/${location.homePath}`,
  } : undefined;
  const keyMethod = vscodeEditor ? "prompt" : client === "vscode" ? "env" : "replace";
  let config: string;

  switch (client) {
    case "codex":
      config = `[mcp_servers.type-club]\nurl = "${url}"\nhttp_headers = { Authorization = "Bearer ${token}" }`;
      break;
    case "claudeCode":
      config = withServer({ type: "http", url, headers });
      break;
    case "opencode": {
      const servers = { "type-club": { type: "remote", url, headers, oauth: false } };
      config = JSON.stringify({ mcp: openCodeVersion === "v1" ? servers : { servers } }, null, 2);
      break;
    }
    case "vscode":
      config = vscodeEditor
        ? JSON.stringify({
          inputs: [{ id: "typeclub-api-key", type: "promptString", description: "Type Club API key", password: true }],
          servers: {
            "type-club": { type: "http", url, headers: { Authorization: "Bearer ${input:typeclub-api-key}" } },
          },
        }, null, 2)
        : withServer({ type: "http", url, headers: { Authorization: "Bearer ${TYPECLUB_API_KEY}" }, tools: ["*"] });
      break;
    case "windsurf":
    case "antigravity":
      config = withServer({ serverUrl: url, headers });
      break;
    default:
      config = withServer({ url, headers });
  }

  return { kind: "file", config, paths, keyMethod, instructions: location?.instructions } as const;
}
