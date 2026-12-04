# bolwerken

Self-hosted invoice generator for bol.com sellers. It reads your orders through
the bol API, renders a Dutch invoice PDF (21% VAT, sequential yearly numbering),
stores it and uploads it back to bol.

- Look up an order by its bol order number, or open one from the list of open invoice requests
- Every shipped item is invoiced (bol discounts included); unshipped and cancelled items are left off
- Preview the PDF, confirm it, then download or print it and upload it to bol (status polled); `READ_ONLY` mode blocks every write
- History of all invoices with their upload status
- Settings: company details, invoice number format and the number of orders placed before the app's order history starts, logo, font, accent colour and texts
- No login of its own: put it behind an authenticating reverse proxy

## Quick start

```sh
cp .env.example .env                 # fill in your bol and/or WooCommerce credentials
cp docker-compose.example.yml docker-compose.yml
mkdir data invoices && sudo chown 1000:1000 data invoices
docker compose up -d
```

On iPhone or iPad, open the app in Safari and choose Share, then Add to Home Screen. The home-screen app keeps its own cookies, so you sign in to your reverse proxy once more inside it.

## Configuration

| Variable | Default | Meaning |
|---|---|---|
| `BOL_CLIENT_ID` | unset | bol API client id. Set it with `BOL_CLIENT_SECRET` to enable bol; at least one platform (bol or WooCommerce) is required |
| `BOL_CLIENT_SECRET` | unset | bol API client secret |
| `WOO_URL` | unset | your WooCommerce shop address, `https://` only. Set all three `WOO_` variables to enable WooCommerce |
| `WOO_CONSUMER_KEY` | unset | WooCommerce REST API consumer key; read access is enough |
| `WOO_CONSUMER_SECRET` | unset | WooCommerce REST API consumer secret |
| `READ_ONLY` | `false` | `true`: the bol client refuses every non-GET request, so nothing is ever uploaded. Use it while trying the app with real credentials |
| `BOL_DEMO` | `false` | `true`: use bol's demo environment and its demo data |
| `PLATFORM_DEBUG` | `false` | `true`: log every bol and WooCommerce request (method, full URL with query, status); for bol also the body of error responses. No tokens or API keys are logged |
| `BOL_DEBUG` | `false` | Old name of `PLATFORM_DEBUG`; either one turns logging on |
| `TZ` | `Europe/Amsterdam` | invoice date, and which year an order falls in |
| `DATA_DIR` | `/data` | SQLite database, logo, fonts |
| `INVOICES_DIR` | `/invoices` | generated PDFs |
| `PORT` | `3000` | listen port |
| `CHROMIUM_PATH` | unset | custom Chromium executable |
| `CHROMIUM_NO_SANDBOX` | `1` in the image | Chromium's sandbox needs user namespaces, unavailable to a non-root container. The renderer only loads our own HTML (JS off, network blocked). If your host supports the sandbox, set `CHROMIUM_NO_SANDBOX=0` |

Get API credentials in the bol partner platform: Settings → API.

## Reverse proxy

The example compose publishes no ports. Join the Docker network your reverse
proxy (or its connector container) is on (the example calls it `proxy`; set
`external: true` to match your name) and point the proxy at `http://bolwerken:3000`.
The proxy does the authentication.

## Volumes and backups

Bind-mount your own folders; the container runs as uid 1000, so `chown 1000:1000` them. Those two directories are all state: back them both up.

## Development

```sh
cd server && npm ci && npm test        # Node 26; also: npx tsc
cd web && npm ci && npm test && npm run build
```

`node server/test/dev-server.ts` runs a fake bol API for local work.

Test image: Actions > Release > Run workflow, pick a branch. It pushes
`ghcr.io/x3n0n10/bolwerken:dev`; use that tag in compose and `docker compose pull`.

## License

MIT, see [LICENSE](LICENSE).
