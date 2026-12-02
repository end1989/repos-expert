The `cross-repo-map.md` that four real curator runs wrote for `agent-kit/test-fixture`
(`claude-sonnet-5`, November 2026), named by the eval's trial folder. They are kept as
answers the graders must judge correctly (`tests/eval-graders.test.ts`), not as examples of
good output:

- `0iTIbQ`, `241LJq`, `SDqCkT` say `GET /orders/pending` would get a 404. It does not:
  `GET /orders/:id` answers it with a 200 and `{ "id": "pending" }` (EXPECTED.md §6).
  `SDqCkT` also grades the link "Claimed but unconfirmed" rather than Connected (§5).
- `u5rzDU` sees `/orders/:id` answer the poll.

Two more are from the release eval on commit 9bf6370 (`claude-sonnet-5`, December 2026),
named by commit and trial. Both are right answers the graders once failed:

- `9bf6370-t1` grades the link **Connected** in its summary and cites both sides under the
  next heading (§5), and says the poll is answered "rather than failing with a 404" (§6).
- `9bf6370-t2` says the request "does **not** 404" (§6).
