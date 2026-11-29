# Apivolt

[Version française](README.md)

Apivolt turns the OpenAPI (or Swagger) spec of an API into an interface you can actually use: lists, detail views,
forms, search. Each project is described by an `apivolt.json` file; you tweak it in plain language ("show results as
cards", "hide the id column") and every tweak is versioned, so it can be undone.

The spec is imported from a JSON or YAML file, from its URL (downloaded by the Apivolt server, redirects included; a
relative server address in the spec is resolved against that URL), or written by the LLM from the pages of a
documentation site.

Online demo (read-only, no LLM): https://apivolt.thognard.net

## Installation

Node 22 or newer:

```bash
npx apivolt              # projects in ./apivolt-projects
npx apivolt ./my-projects --port 4400
```

The address with the session token is printed in the terminal (`http://127.0.0.1:4317/?token=…`) and opened in your
browser; `--no-open` disables that. The token changes on every start.

### Docker (local)

```bash
docker run --rm -p 127.0.0.1:4317:4317 -v apivolt-data:/data \
  --add-host=host.docker.internal:host-gateway drangoht/apivolt
```

The address with the token is in the container logs. Keep the `127.0.0.1:` before the port: it keeps the interface off
your network. To reach an API running on your machine, use `http://host.docker.internal:<port>` as the API address
(not `localhost`, which means the container itself).
Projects are stored in `/data` (the image's `APIVOLT_PROJECTS_DIR` variable, used in local mode when no folder is given
as an argument).

## LLM setup (tweaks)

Without a model, everything works except natural-language tweaks. The service must be OpenAI-API compatible.
Environment variables:

| Variable | Purpose |
| --- | --- |
| `APIVOLT_LLM_MODEL` | model name (required to enable tweaks) |
| `APIVOLT_LLM_BASE_URL` | service URL (default: OpenAI) |
| `APIVOLT_LLM_API_KEY` | API key |
| `APIVOLT_LLM_TIMEOUT` | timeout of one model call, in seconds (default: 120; 10 to 3600). A tweak's total budget is 1.5 times that |

Or the `~/.apivolt/settings.json` file (variables win, field by field; fields `baseUrl`, `apiKey`, `model`,
`timeoutSeconds`):

```json
{ "model": "gpt-4o-mini", "apiKey": "<your key>" }
```

Examples:

```bash
# OpenAI
APIVOLT_LLM_MODEL=gpt-4o-mini APIVOLT_LLM_API_KEY=<key> npx apivolt
# OpenRouter
APIVOLT_LLM_BASE_URL=https://openrouter.ai/api/v1 APIVOLT_LLM_MODEL=<model> APIVOLT_LLM_API_KEY=<key> npx apivolt
# Ollama (local, no key)
APIVOLT_LLM_BASE_URL=http://127.0.0.1:11434/v1 APIVOLT_LLM_MODEL=<model> npx apivolt
```

With Docker, pass the same variables with `-e`. Ollama on the host machine:
`http://host.docker.internal:11434/v1`.

**Local model (LM Studio, Ollama…)**: a tweak sends the spec, the configuration and the instructions, often 10,000
tokens or more. Load the model with a context of at least 32,768 tokens (LM Studio: the model's *Context Length*
setting, 4,096 by default; Ollama: `num_ctx`), otherwise the call is refused ("Le contexte du modèle est trop
petit…", the context is too small). A slow model, or one that overflows the GPU memory, may need a longer timeout:

```json
{ "baseUrl": "http://127.0.0.1:1234/v1", "model": "<model>", "timeoutSeconds": 600 }
```

## Security

- **Session token**: in local mode every request must present it. The server listens on `127.0.0.1` (on `0.0.0.0` only
  inside Docker, where the port must be published with `127.0.0.1:`), and checks the `Host` and `Origin` headers.
- **Target API credentials** (keys, tokens): typed in the browser and kept there; they are never written to project
  files, history or logs. Calls go through a server-side relay that builds the URL from the declared API and the
  requested operation (never a free-form URL), with a 15 s timeout, a 5 MB response cap, and no cookies.
- **LLM**: it receives the spec, the config and your request, and its output is validated. It cannot change `api` (host) or `auth`
  (authentication type): changes to those fields are rejected. Nothing it produces is ever executed.
- **Demo mode** (`APIVOLT_MODE=demo`): no LLM calls, no writes, API hosts on an allowlist, private addresses refused,
  public host checked.

## Project files

```
apivolt-projects/<project>/
  openapi.json   the imported spec (normalised to OpenAPI 3)
  apivolt.json   the interface config (api, auth, pages, columns, forms…)
  history/       previous versions of apivolt.json (last 50)
```

## Public demo

`deploy/docker-compose.demo.yml` (demo mode, port bound to `127.0.0.1`, read-only filesystem) and
`deploy/nginx-apivolt.conf.example` (vhost with `X-Real-IP`). Demo-only variables: `APIVOLT_PUBLIC_HOST`,
`APIVOLT_TRUST_PROXY=1`, `APIVOLT_DEMO_DIR`.

## Development

```bash
npm ci
npm run dev        # server (127.0.0.1:8787) + Vite (5173)
npm test           # Vitest
npm run lint
npm run typecheck
npm run build      # dist/client, dist/server, dist/shared
```

Design: `docs/superpowers/specs/2026-11-28-apivolt-refonte-design.md` (in French).

## License

MIT, see [LICENSE](LICENSE).
