---
name: memory
description: Use the memory graph — entities, relations and observations that persist between sessions, so a decision or gotcha learned in one session is there in the next. Use when asked to remember something for later, to recall what an earlier session established, or when a fact is worth keeping for a reader who never saw this one.
---

# memory

Three nouns. **Entities** are nodes: a unique name and an `entityType`.
**Observations** are facts attached to an entity, one idea per string.
**Relations** are typed edges between entities, reading as a sentence —
`Alice` → `works_at` → `Acme`.

The graph outlives the session, so the reader is a model with no access to this
conversation or to the directory you were working in. That is the bar for
writing: state the fact so it stands alone.

## Read before you write

1. `search_nodes` with a short phrase. It matches entity names, entity types and
   observation text; results carry the matching entities and, in `neighbors`,
   the far end of every relation touching them.
2. `open_nodes` on the one or two names you care about, for their observations
   and the same `neighbors`.
3. `read_graph` is all of it, and it is large — tens of KiB even on a modest
   graph. Clients that cap tool results answer with an `{ omitted: true }` stub
   instead of the graph, so narrow the query rather than reading everything.

Search is a literal phrase, case-insensitive: `%` and `_` are ordinary
characters. Queries under three characters fall back to a substring scan, where
they _are_ wildcards.

## Write

- `create_entities` ignores a name that already exists — **including the
  observations in that payload**, which are only stored when the entity is new.
  For an entity you know, use `add_observations`. The reply lists only what was
  created, so an entity missing from it was ignored.
- `add_observations`: one idea per string. `"runs on Node 24 for node:sqlite"`
  is findable later; a paragraph is not.
- `update_observations` is the only in-place edit. `match` must be the exact
  current text, and the batch fails whole if a match is absent or if the
  replacement already exists on that entity. Replacing text with itself is an
  error, not a no-op.
- `create_relations` skips duplicate edges. Most types write only the edge you
  name; `part_of`/`contains`, `parent_of`/`child_of` and `member_of`/`has_member`
  close themselves at write time, so name one direction and do not write the
  inverse by hand.
- Deletes (`delete_entities`, `delete_observations`, `delete_relations`) report
  what actually matched and are idempotent. Read the counts: observations are
  addressed by content, so a near-miss deletes nothing and says so.

## Identity

The name is the key, compared with ASCII case folded only; whitespace counts.
`Cafe` and `café` are two entities. Fix a wrong name by creating the right
entity and moving the observations over, not by writing the fact twice.

## Keep out

- Credentials, tokens, anything you would not put in a chat message.
- What a file already says. It drifts and stays authoritative; store the path
  and why it matters instead.
