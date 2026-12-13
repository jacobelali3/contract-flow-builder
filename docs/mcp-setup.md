# Connect a local MCP client

Contract Visualiser exposes an optional Streamable HTTP endpoint for one project. Use a loopback-only Next.js instance with one trusted local operator. The browser workflow works with MCP disabled. The external client supplies any model or account it uses.

## Configure the server

1. Start the application with `npm run dev` and create or open the project in the browser. Use its stable project ID from the workspace or the authenticated `/api/projects` response.
2. Put the following values into the ignored `.env.local` file. Use `openssl rand -hex 32` to generate the private 64-character token. Keep the token out of Git, shared transcripts and client configuration files.

   ```dotenv
   CONTRACT_VISUALISER_MCP_ENABLED=true
   CONTRACT_VISUALISER_MCP_PROJECT_ID=your-project-id
   CONTRACT_VISUALISER_MCP_TOKEN=your-private-token
   CONTRACT_VISUALISER_MCP_SCOPE=read
   CONTRACT_VISUALISER_MCP_HOST=127.0.0.1:3000
   ```

3. Restart the application. Use the exact local authority configured in `CONTRACT_VISUALISER_MCP_HOST` for the MCP URL. If you change the port, update the Next.js launch port and MCP URL together. The endpoint uses plain HTTP over loopback.
4. Open MCP settings in the browser. **Enabled** means the endpoint has a valid grant. **Unavailable** means MCP was enabled but the configuration or database could not be used. **Disabled** means access is off or the configured token was revoked. Last-tool activity appears separately after an authenticated tool call.

The default `read` scope enables inspection. Set `CONTRACT_VISUALISER_MCP_SCOPE=draft` and restart to allow draft creation, edits and submission for human review. A stored project ID is required in both modes.

## Connect Codex

Add this entry to your Codex MCP configuration. Provide the matching token as `CONTRACT_VISUALISER_MCP_TOKEN` in the environment of the Codex process.

```toml
[mcp_servers.contract_visualiser]
url = "http://127.0.0.1:3000/api/mcp"
bearer_token_env_var = "CONTRACT_VISUALISER_MCP_TOKEN"
```

Start Codex where it can reach the server loopback address. Discover tools and call `get_architecture` with the granted `projectId` and `selector: {}`. Select an approved snapshot with `selector: { version: 0 }`, or a draft with `selector: { draftId, revision }`. Pin the revision while inspecting a change. The [client playbook](plans/04-mcp.md#client-playbook) describes when to create, revise and submit a draft.

| Scope | Tools |
| --- | --- |
| `read` | `get_architecture`, `get_component`, `get_definition`, `get_execution_flow`, `get_preview` |
| `draft` | All read tools, plus `create_revision`, `apply_operations`, `submit_for_review` |

Each mutation takes a stable `requestId`. To retry an interrupted mutation, send the original arguments and request ID. A successful `submit_for_review` returns the frozen review reference for the human browser workflow. The browser session owns approval.

## Read large results

Tool results put data in `structuredContent` and include equivalent text for MCP clients that display text. For a large read, `format: "json-chunk"` supplies a `chunk` and `nextCursor`. Repeat the call with the original arguments and the returned `cursor`. Concatenate chunks in order until `nextCursor` is `null`, then parse the complete JSON. An `INVALID_CURSOR` error means the projection changed or the cursor is invalid. Read again from the first page using an explicit version or revision.

A large `apply_operations` response returns the saved revision and counts in `preview`. Use `get_preview` with that `draftId` and `revision` to retrieve its full diff and diagnostics. A structured tool error carries `error.code`, `error.message` and any available details.

## Revoke access

Use **Disconnect client** in browser settings to revoke the configured credential in this database. Calls with that token are rejected after revocation, including after a server restart. To reconnect after revocation, configure a fresh token on both sides and restart. You can also set `CONTRACT_VISUALISER_MCP_ENABLED=false` and restart to disable the endpoint.

A disconnected client leaves its persisted drafts and pending reviews available in the browser. The activity timestamp records the last tool call. It does not indicate a live connection. Revocation and tool activity store the token digest and redacted tool metadata. The local trust boundary includes programs with direct access to the application host or its database.

Run `node --import tsx --test tests/mcp.test.ts` to verify SDK discovery, browser parity, review permissions, revocation and paginated definition content.

For the browser and SDK acceptance test, use a dedicated database and configure a fresh project with `draft` scope. The test publishes a baseline fixture, verifies competing edits against that baseline, and revokes its token through the browser. Start the dedicated server on port 3017 and pass the same project ID and credential to the test environment.

```sh
ACCEPTANCE_MCP_PROJECT_ID="$CONTRACT_VISUALISER_MCP_PROJECT_ID" \
ACCEPTANCE_MCP_TOKEN="$CONTRACT_VISUALISER_MCP_TOKEN" \
PLAYWRIGHT_BASE_URL=http://127.0.0.1:3017 PLAYWRIGHT_EXTERNAL_SERVER=true \
  npm run test:e2e -- tests/mcp-live.spec.ts
```
