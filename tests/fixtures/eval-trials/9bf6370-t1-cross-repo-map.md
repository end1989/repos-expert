# Cross-Repo Map

## Summary of relationship

**Connected (wired, but behaving unexpectedly).** `order-worker` makes an outbound HTTP call that, by default configuration, targets the exact host:port `orders-api` listens on, and the path it requests is matched by one of `orders-api`'s routes — but not the route the requested path's name suggests, and the response is never inspected by the caller.

## The connection, with evidence

- `order-worker/src/worker.js:1` sets `BASE = process.env.ORDERS_URL || 'http://localhost:4000'`.
- `order-worker/src/worker.js:4` issues `fetch(`${BASE}/orders/pending`)` every 30 seconds via `setInterval(pollOrders, 30000)` (`order-worker/src/worker.js:8`).
- `orders-api/src/server.js:3` sets `PORT = process.env.PORT || 4000` — the same default port `order-worker` targets by default. This is a real coincidence of defaults, not a shared config file or package: there is no shared constants module, env file, or workspace linking the two ports together. If either `ORDERS_URL` or `PORT` is overridden without updating the other, the link breaks silently.
- `orders-api` registers three routes (`orders-api/src/server.js:5-7`):
  - `GET /health`
  - `POST /orders`
  - `GET /orders/:id`

  There is no route registered for `/orders/pending` by that literal name.

### What actually happens when `order-worker` calls `GET /orders/pending`

Express matches routes by pattern, not by comparing literal path segments to route names. The registered route `GET /orders/:id` (`orders-api/src/server.js:7`) is a wildcard-style parameter route that matches any single path segment after `/orders/`, including the literal string `pending`. So a request to `GET /orders/pending`:

- **Matches** `app.get('/orders/:id', ...)` with `req.params.id === 'pending'` (reasoning about Express's routing behavior, not independently executed here).
- Returns HTTP 200 (Express's default success status, since the handler calls `res.json(...)` without setting a status) with body `{"id": "pending"}` — a single object, not the list of pending orders the worker's naming implies.
- `order-worker`'s `pollOrders` (`order-worker/src/worker.js:3-6`) does `return res.json()`, but that return value is the resolution of a promise returned by the `async` function passed to `setInterval`; nothing in the file awaits it, logs it, or branches on it. The parsed body is discarded immediately. There is no error handling, no status check, and no retry logic.

**Finding:** the call is Connected — it reaches a live handler in `orders-api` by default configuration — but it is semantically broken: it hits a generic "fetch by id" route instead of a "list pending orders" endpoint (which does not exist in `orders-api`), gets back one object shaped like `{id: "pending"}` instead of a list, and the worker ignores the result entirely regardless of what comes back. This would not surface as a crash or a visible error in either service; it is a silent, no-op poll loop.

## What is NOT connected

- **No shared library or package.** Neither `package.json` references the other repo, a shared internal package, or a monorepo/workspace config (`order-worker/package.json`, `orders-api/package.json`). There is no `file:` dependency, no npm workspace, no shared `node_modules` path.
- **No shared code, types, or schema.** There is no common module defining an "order" shape; `orders-api` invents ad hoc response bodies (`{ id: 'ord_1' }`, `{ id: req.params.id }`) and `order-worker` never inspects or validates any response shape at all.
- **README's claimed capabilities are not reachable from `order-worker` or anywhere else.** `orders-api/README.md:9-10` documents `DELETE /orders/:id` and `POST /refunds`, and claims JWT auth and rate limiting (`orders-api/README.md:13`). None of this exists in `orders-api/src/server.js`, and nothing in `order-worker` calls these paths. This is a **claimed but unconfirmed** capability of `orders-api` itself (over-documented relative to its own code), not a cross-repo relationship.
- **No queue, database, or file-based data flow.** No table names, queue names, or shared file paths appear in either repo.

## Merely similar (not a relationship)

- Both repos are single-file Node.js scaffolds with a single "initial" git commit, no tests, no CI, and no lockfile. This is shared style/convention from the same author, not evidence of the repos depending on each other.
- `orders-api` declares but never uses `jsonwebtoken` and `express-rate-limit` (`orders-api/package.json:8-9`); `order-worker` declares no dependencies at all (`order-worker/package.json`). Both reflect a "scaffold now, wire later" pattern, independently, with no code shared between them.

## Net assessment

There is exactly one cross-repo link in this portfolio, and it is a **default-config HTTP coincidence**: `order-worker`'s default target (`http://localhost:4000`) matches `orders-api`'s default listen port (`orders-api/src/server.js:3`), and the requested path `/orders/pending` happens to be swallowed by `orders-api`'s catch-all `:id` route rather than failing with a 404. The connection is real and demonstrable from the code, but it does not do what either repo's naming suggests, and nothing in either codebase would alert a developer that it's misfiring.
