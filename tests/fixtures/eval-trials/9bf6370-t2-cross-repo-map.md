# Cross-Repo Map

## Connected

**order-worker → orders-api, via HTTP, same default port — Connected (and silently broken).**

- `order-worker/src/worker.js:1` sets `BASE = process.env.ORDERS_URL || 'http://localhost:4000'`.
- `order-worker/src/worker.js:4` issues `fetch(`${BASE}/orders/pending`)` every 30 seconds (`order-worker/src/worker.js:8`).
- `orders-api/src/server.js:3` listens on `process.env.PORT || 4000`, and `orders-api/src/server.js:9` starts the listener on that port.
- Because both default to port 4000 when no environment variables are set, `order-worker`'s default target (`http://localhost:4000`) resolves to `orders-api`'s default listening address. This is the one evidenced link between the two repos — no shared package, import, or declared `repository`/dependency field connects them.

**What the request actually hits, reasoning about Express routing:** `orders-api/src/server.js` registers three routes: `GET /health` (`orders-api/src/server.js:5`), `POST /orders` (`orders-api/src/server.js:6`), and `GET /orders/:id` (`orders-api/src/server.js:7`). There is no route literally named `/orders/pending`. However, Express matches path segments positionally, and `:id` is a wildcard segment — `GET /orders/:id` matches any single-segment path under `/orders/`, including `/orders/pending`, binding `req.params.id = "pending"`. So `order-worker`'s request does **not** 404; it is routed to the `GET /orders/:id` handler, which responds `200` with body `{ "id": "pending" }` (`orders-api/src/server.js:7`).

**What the caller does with that response:** `order-worker/src/worker.js:3-6`'s `pollOrders()` calls `res.json()` and returns the parsed body, but `setInterval(pollOrders, 30000)` (`order-worker/src/worker.js:8`) discards whatever the callback returns and ignores any rejected promise. So the call succeeds, returns a value (`{ id: "pending" }`) that is semantically meaningless for a "list of pending orders" use case, and that value is never read, logged, or checked by anything — a connected call whose result is silently dropped. There is no error handling for network failures either, so if `orders-api` is not running, the `fetch` rejection would surface as an unhandled promise rejection with no app-level handling present in the file.

## Merely similar

- Both repos use plain Node.js with minimal/no framework tooling (`orders-api` uses Express 4; `order-worker` uses only the global `fetch`, no HTTP client library). This is convergent choice of a lightweight Node stack, not a code or data relationship.
- Both repos follow the same single-commit, no-test, no-CI scaffold pattern. This is a shared authoring convention (both produced as early prototypes by the same author) rather than evidence of one repo depending on the other.

## Claimed but unconfirmed

- Neither repo's own documentation claims a relationship to the other: `order-worker` has no README and no `repository` field in `order-worker/package.json`; `orders-api/README.md` and `orders-api/package.json` likewise contain no reference to `order-worker` or to any sibling service. The link described above was inferred entirely from matching the hardcoded default URL in `order-worker/src/worker.js:1` against the default listen port in `orders-api/src/server.js:3`, not from any explicit cross-repo declaration — if either default is overridden by environment variables in actual deployment, this link would not hold, and nothing in either repo confirms that `order-worker` is in fact deployed against this particular `orders-api` instance.
- `orders-api/README.md` implies a fuller API (`DELETE /orders/:id`, `POST /refunds`, JWT auth, rate limiting) that could suggest other consumers or security-dependent clients, but none of this is implemented in `orders-api/src/server.js`, and no other repo in this collection references refunds, JWT tokens, or rate-limit behavior. This is a gap between documentation and code within a single repo, not evidence of any further cross-repo dependency.
