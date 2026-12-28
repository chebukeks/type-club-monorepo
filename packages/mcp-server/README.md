# @type-club/mcp-server

Official [Model Context Protocol (MCP)](https://modelcontextprotocol.io/) server for the **Type Club** writing and publishing platform.

Allows AI assistants (Claude Desktop, Cursor, Antigravity, etc.) to securely read articles, perform searches, manage drafts, invite collaborators, edit content directly, and propose or review edits in **Advisor mode** (советник).

---

## Features

- 🔍 **Search & Filter**: Find public articles and personal drafts by title, author, or role.
- 📖 **Read Articles**: Retrieve raw Markdown or clean content with suggestions stripped/annotated.
- ✍️ **Create & Update**: Draft articles, update titles, visibility (`private`, `link`, `public`), and custom slugs.
- 👥 **Collaborate**: Invite co-authors (direct editing) and advisors (suggestion mode), or remove collaborators.
- 💡 **Advisor Mode (Suggestions)**: High-level `propose_suggestion` tool automatically generates Type Club suggestion marks (`<span class="suggestion-delete">`, `<span class="suggestion-insert">`, `<span class="suggestion-note">`) attributed to the AI assistant.
- ✅ **Review Suggestions**: Inspect pending suggestions and accept or reject them via `review_suggestion`.
- ⚡ **Real-Time Collaboration Sync**: Transparently syncs edits with active collaborators over WebSocket via Yjs CRDT.
- 🛡️ **Strict Security & Scopes**: Personal Access Tokens (PAT, `tc_pat_...`) hashed with SHA-256 in PostgreSQL, with granular scopes (`articles:read`, `articles:suggest`, `articles:write`, `articles:manage`, `articles:delete`) and guardrails (`confirm: true` for destructive operations).

---

## Quick Start

1. Open **Settings → API Keys & MCP** in Type Club and choose your client.
2. Create an API key with the permissions you need.
3. Copy the setup prompt into your agent or follow the manual connection instructions. Enter your API key in your client's settings.

The hosted server uses Streamable HTTP at `https://type-club.ru/api/mcp`. Clients that accept headers send the Type Club API key as an `Authorization: Bearer` token. The ChatGPT connector uses a private connection URL from the API key window.

---

## Tools Reference

Existing client configurations and article scopes remain valid. Create a key with the additional scopes you need in Settings → API Keys & MCP. Project membership and role restrictions still apply. Team sharing, invitations and chat posts require `confirm: true`.

| Tool | Scopes Required | Description |
|---|---|---|
| `search_articles` | `articles:read` | Search articles by query, author, and scope (`public` vs `my`) |
| `get_article` | `articles:read` | Fetch article by ID or `author`/`slug`, with format selection |
| `create_article` | `articles:manage` | Create a new article draft |
| `update_article` | `articles:manage` | Update title, slug, or visibility (`confirm: true` required when publishing) |
| `delete_article` | `articles:delete` | Permanently delete an article (`confirm: true` required) |
| `edit_content` | `articles:write` | Direct content rewrite or targeted patch (collaborative articles sync via Yjs) |
| `propose_suggestion` | `articles:suggest` | Propose an advisor suggestion with diff and note |
| `list_suggestions` | `articles:read` | List all pending advisor suggestions on an article |
| `review_suggestion` | `articles:write` | Accept or reject a suggestion by its `odId` |
| `list_collaborators` | `articles:read` | List co-authors and advisors |
| `invite_collaborator`| `articles:manage` | Invite a collaborator (`coauthor` or `editor`) |
| `remove_collaborator`| `articles:manage` | Remove a collaborator |
| `list_comments` | `articles:read` | List comments for an article |
| `add_comment` | `articles:write` | Add a comment to an article |
| `delete_comment` | `articles:delete` | Delete a comment |
| `list_projects`, `get_project` | `projects:read` | Projects, pending invitations, members and materials |
| `get_project` with stages | `projects:read` + `board:read` | Read each article's `board_stage` when the member can view the board |
| `move_project_card` | Same + `board:move` | Requires permission to move cards. Pass current `expected` and target `stage` from `board_columns[].id`. Archived cards must be restored in the app first. Refresh after a conflict. Does not publish. |
| `create_project`, `create_project_folder` | `projects:write` | Create projects and folders |
| `create_project_draft`, `place_project_article` | `projects:write` + `articles:manage` | Share a draft or existing article with the team, or move an article |
| `invite_project_member` | `projects:invite` | Invite by nickname |
| `list_project_messages` | `chat:read` | Read project chat history |
| `send_project_message` | `chat:send` | Send a message or reply |
| `list_notifications` | `notifications:read` | Read notifications |
| `mark_notification_read` | `notifications:read` + `notifications:write` | Mark one notification as read |
| `list_article_tasks` | `articles:read` | Get checkbox IDs and states |
| `set_article_task` | `tasks:write` or `articles:write` | Change a shared checkbox in document mode |

---

## Resources & Prompts

### Resources
- `typeclub://articles/my`: Current user's articles.
- `typeclub://article/{id}`: Article content in markdown.

### Prompts
- `review_article`: Pre-built prompt to proofread an article and generate non-destructive suggestions in advisor mode.
- `brainstorm_article`: Pre-built prompt to search existing articles, brainstorm an outline, and create a draft.

---

## Hosting and development

Docker Compose runs the Streamable HTTP service on the private Type Club network. Nginx serves it over HTTPS at `/api/mcp`. Deploy the service and the Nginx configuration together.

To run the HTTP service alongside the local API and collaboration server:

```bash
npm run build:mcp
node packages/mcp-server/dist/index.cjs --transport http
```

The Vite dev server forwards `/api/mcp` to port 3005. The standalone service defaults to `127.0.0.1:3005`, with the backend at `http://localhost:8000` and collaboration at `ws://localhost:8001`.

The local subprocess transport remains available through `node packages/mcp-server/dist/index.cjs` with `TYPECLUB_API_KEY` set in its environment. Legacy SSE is available for local use through `--transport sse`.
