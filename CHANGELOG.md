# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> History prior to 0.4.13 was reconstructed from the git log. Patch versions
> that were published but did not appear as explicit version-bump commits
> (for example, several points between 0.1.11 → 0.3.2, 0.4.5 → 0.4.10, and
> 0.4.11 → 0.4.13) are rolled into the surrounding visible release.

## [0.8.0] - 2026-08-12

### Added

- **Records function for `list` and `search`** — either builder now accepts a
  `(context) => records` function in place of a model:
  `app.use('/items', list(fetchItems, { ...same options as before }))`. The
  function receives the operation context (the same object an `action` handler
  gets) and returns an array of records — or `{ rows, count }` to report an
  unpaged total — which then flow through the rest of the pipeline exactly as if
  Sequelize had queried and returned them. Useful for collections that are not a
  table: an upstream API, a cache, raw SQL, or a computed set.

  The context carries the resolved request intent so the function does not have
  to re-parse anything: `context.filtering` (alias-resolved, validated against
  the allow/block lists), `context.ordering`, `context.paging`
  (`{ page, size, limit, offset }`), and `context.count_only`. The function may
  also `cancel_operation` or write its own response, like an action handler.

  The full request lifecycle still runs around it — `authorize`, `middleware`,
  `pre`/`post` hooks, `serialize`/`serialize_record`, the error funnel — as do
  `id_mapping`, `aliases`, paging and ordering defaults, the filtering/ordering
  allow and block lists, `flattening`, and the `meta_show_*` options. Only the
  options that describe a database query drop out (`model_options` scopes and
  schema, `disable_subquery`, paranoid/`allow_include_deleted`,
  `auto_relation_id_mapping`). Passing a function to any other operation throws
  at startup.

  This change is purely additive and backward compatible — model-backed `list`
  and `search` behavior is unchanged. See
  [documentation/records_function.md](documentation/records_function.md).

- **`create_apialize`** — the instance factory is now exported under a
  snake_case name matching the rest of the public option and helper vocabulary
  (`id_mapping`, `apply_where`, `cancel_operation`, …). `createApialize` remains
  exported and is the exact same function, so existing code keeps working; the
  documentation now uses `create_apialize` throughout.

### Fixed

- **`apialize_context` set as a `createApialize` default now selects the model's
  per-context config block.** The context was read from the call-site options
  alone, one line before the instance defaults were merged in, so an instance
  default landed in the final options — where it did nothing — without ever
  choosing which `Model.options.apialize.<operation>.<context>` block applied.
  Every builder now resolves the context from the call site _and_ the instance
  defaults (call site wins), for both the option block and the `model_options`
  block, covering `list`, `search`, `single` (including its `HEAD` route),
  `create`, `update`, `patch`, `destroy`, and `action`. Naming the context at
  the call site is unaffected.

## [0.7.0] - 2026-06-28

### Added

- **`action` operation** — a first-class builder for custom domain verbs (e.g.
  `POST /orders/:id/pay`, `POST /orders/import`) that share the full CRUD request
  lifecycle: the `authorize` gate, an optional scoped record load, a managed
  transaction, `pre`/`post` hooks, the error funnel, response serialization, and
  an OpenAPI descriptor. Available as the top-level `action(model, options,
modelOptions?)` and on `createApialize` instances. The handler receives the
  operation `context` (`(ctx)`) and its return value becomes the response body.
  Resource actions (a path with a route param) load `ctx.record` with a scoped
  `findOne` (404 when missing); collection actions (no param) run without a
  record. A thin `from`/`to` transition guard validates and writes a single
  status field (`status_field`, default `'status'`), with `load.lock` to prevent
  concurrent double-transitions. Fails closed: a standalone action requires an
  `authorize` function or `public: true`.
- **`actions: [...]` on `single`** — sugar that builds an `action` per entry,
  mounted under the single's param path (`/:param/<path>`). Each entry inherits
  the parent single's `authorize`, scoped `load`, `id_mapping`, `param_name`, and
  `error` unless it overrides them. A new `load` option on `single` supplies the
  inherited row-level scoping.
- `createApialize` now accepts an `action` defaults block, and the OpenAPI
  generator emits an operation per action at the correct path and method.

  This change is purely additive and backward compatible — `member_routes`,
  `related`, and all existing CRUD behavior, option names, response envelopes,
  and status codes are unchanged. See
  [documentation/actions.md](./documentation/actions.md).

## [0.6.1] - 2026-06-03

### Added

- `apply_include` context helper — appends a Sequelize `include` (or an array of
  includes) to the current query, merging with any includes already present
  instead of replacing them. Available in pre/post hooks as
  `context.apply_include` (camelCase `applyInclude` alias) and on `req.apialize`.
  See [documentation/context_helpers.md](./documentation/context_helpers.md).
- `apply_options` context helper — applies arbitrary Sequelize query options in a
  single call, replacing verbose `context.apialize.options.*` assignments. `where`
  and `include` are merged with any existing values; other keys (for example
  `attributes`) overwrite. Exposed as `context.apply_options` (camelCase
  `applyOptions` alias) and on `req.apialize`.

### Changed

- Ordering and paging for `list` and `search` now treat the pre hook as the most
  specific layer of the precedence chain (`operation defaults → model config →
endpoint config → user input → pre hook`). An `order`, `limit`, or `offset` set
  in a pre hook (for example via `apply_options`) now **overrides** the request's
  `orderBy`/paging query params and the configured defaults, instead of being
  discarded by the list/search pipeline. When a pre hook leaves them unset,
  behavior is unchanged.

## [0.6.0] - 2026-06-01

### Added

- `authorize` option on every operation (and on the `createApialize` config /
  `crud`) — a call-level access gate, `(req, context) => boolean`, run before
  pre hooks and any query. A falsy return responds **403 Forbidden** and the
  operation never executes (no transaction, no reads/writes); a truthy return
  lets it proceed. Supports async, follows the standard precedence, and applies
  to `single` GET and HEAD. For row-level rules, scope with `model_options` or a
  `pre` hook. See
  [documentation/authorization.md](./documentation/authorization.md).
- `serialize` option on every operation (and on the `createApialize` config /
  `crud`) — a function called as `(req, context)` whose return value replaces
  the response envelope. `context.payload` holds the default envelope the
  endpoint would have returned, and `context.operationType` identifies the
  operation. It runs after `post` hooks and follows the standard precedence
  (instance default < model config < call-site). When omitted, the endpoint's
  default envelope is returned unchanged. The operation context now also
  exposes `operationType`.
- `serialize_record` option — a per-record serializer called as
  `(record, context)`, applied per-row to `data` for list/search and once to
  `record` for single, leaving the envelope shape intact. Lets a single
  record-shaping function be shared across endpoints (e.g. compact chips from
  deep includes). Runs before `serialize`; supports async; configurable on the
  operation, `crud`, or `createApialize` with the standard precedence.
- `error` option on every operation (and on the `createApialize` config) — a
  function called as `(error, info)` whenever an operation throws, where `info`
  carries `{ operation, source, req, res }`. When omitted, apialize logs the
  error with [pino](https://github.com/pinojs/pino) to stderr (replacing the
  previous `console.error` calls). The handler follows the same precedence as
  other options (built-in pino default < instance default < model config <
  call-site), and `createApialize({ error })` is a top-level shortcut for
  `default.error`. Because the handler is resolved from configuration,
  different instances/endpoints can use independent logging setups; only the
  built-in pino fallback is shared. Adds `pino` as a runtime dependency.
- `createApialize(config)` — builds an apialize instance pre-bound to
  application-wide default options that can be shared across a codebase. The
  returned object mirrors the top-level module (`crud`, `list`, `single`,
  `create`, `update`, `patch`, `destroy`, `search`, `mount`, `openapi`,
  `apializeContext`), with every builder applying the supplied defaults. The
  config accepts a global `default` block plus an optional block per operation;
  both snake_case and camelCase option names are supported, along with a
  per-block `model_options`. Resolution precedence is built-in defaults <
  instance defaults < model `apialize` config < call-site options. See
  [documentation/create_apialize.md](./documentation/create_apialize.md).

## [0.5.0] - 2026-05-25

### Added

- `paranoid` / soft-delete awareness for `list`, `search`, `single` (including
  `HEAD`), and `destroy`. Soft-deleted rows are excluded by default. To allow
  clients to opt in via `?api:include_deleted=1` (or `include_deleted: true`
  in the `search` body), the developer must set `allow_include_deleted: true`
  on the operation — the default is `false`, so default behavior is unchanged
  from the pre-feature library. To allow `?api:force=1` hard delete on
  `destroy`, the developer must set `allow_force_destroy: true` (also default
  `false`). Both behaviors are inert on non-paranoid models. The generated
  OpenAPI spec only advertises `api:include_deleted` / `api:force` when their
  respective opt-in flags are set, so the spec accurately reflects what each
  endpoint actually accepts.
- OpenAPI 3.1 spec generation via a new top-level `openapi({ info, routes,
servers, security, components })` export. Each operation builder now
  attaches a descriptor (`router.apialize._descriptor`) carrying the model,
  operation type, and resolved config; `openapi()` walks those descriptors
  and emits paths, parameters, request bodies, response schemas, and a shared
  `ApializeError` component. Sequelize attribute types are mapped to
  JSON-Schema types/formats (INTEGER, BIGINT, UUID, DECIMAL, ENUM, BOOLEAN,
  DATE, JSON, …) with nullability, defaults, and `maxLength` preserved.
  Create input schemas exclude auto-increment IDs and managed timestamps and
  mark `NOT NULL`-without-default fields as `required`. Paranoid models
  advertise `api:include_deleted` on read operations and `api:force` on
  `destroy`.
- `openapi.mount(app, path, router)` (also re-exported as the top-level
  `mount`) — a drop-in replacement for `app.use(path, router)` that records
  the mount in a registry without monkey-patching Express. Routing behavior
  is identical.
- `openapi.fromApp(app, options)` — auto-discover every apialize router
  registered with `mount()` (including ones nested inside plain
  `express.Router()`s that also used `mount()`) and emit a complete spec, so
  callers don't have to list every route twice. `crud(model)` now uses
  `mount` internally, so it auto-discovers without any extra work.
- `documentation/openapi.md` — guide covering Swagger UI hookup, OpenAI
  Custom GPT specifics (servers/security, 30-operation limit, sub-spec
  filtering), the full Sequelize-attribute → JSON-Schema mapping table, and
  integration targets for Swagger UI, Postman, `openapi-generator-cli`,
  `openapi-typescript`, Redoc / Stoplight / Scalar, and OpenAI tool-call /
  MCP bridges.
- TypeScript declarations (`index.d.ts`, with the `types` field wired up in
  `package.json`) covering every public operation builder, options bag, hook
  context, OpenAPI types, and an `Express.Request.apialize` augmentation.
  A compile-only smoke fixture under `type-tests/` verifies the surface with
  `tsc --strict --noEmit`.
- `files` allowlist in `package.json` so npm publishes only `src/`,
  `index.d.ts`, `README.md`, `CHANGELOG.md`, and `documentation/`.

## [0.4.13] - 2026-05-24

### Added

- `is_null`, `not_null`, `is_empty`, `not_empty` filter operators, with tests
  for null/empty handling.

### Changed

- Project-wide ESLint pass and lint error cleanup.
- Flattening improvements.

## [0.4.11] - 2026-03-20

### Added

- `count_only` mode for `list` and `search` (`api:count_only=1`) returning only
  the row count.
- HEAD optimization for `single` — issues a count query instead of loading the
  full record (RFC 9110 §9.1).

### Changed

- HEAD handler now runs `pre` and `post` hooks consistently with GET.
- Validation middleware delegates to Sequelize's built-in validation paths.
- Processors simplified to use built-in `Object.assign` for value copying
  instead of a custom helper.
- Shared the create/patch/update record-preparation logic.
- Documentation updates; dependencies bumped.

## [0.4.10] - 2026-03-19

### Added

- `max_page_size` option for `list` and `search`.
- Bulk-create body validation.

### Changed

- Standardized error-response shape across operations.
- Refactored repeated validation logic to reduce divergence.
- Performance: faster foreign-key mapping lookup; fixed slow bulk-operation FK
  mapping path; removed repeated BIGINT coercion.
- Tests reorganized into per-operation folders.
- Dependency updates and project-wide formatting.

### Fixed

- `null == undefined` bypass in filter handling.
- SQL `LIKE` wildcards (`%`, `_`, `\`) are now escaped in user-supplied values.
- Sort direction is now strictly validated against `ASC`/`DESC`.
- User-supplied field names sanitized in error messages to prevent reflected
  XSS when responses are rendered.

## [0.4.5] - 2025-12-05

### Added

- Field-aliasing support across all CRUD and search operations
  (`field_aliases` / `aliases`).
- `allow_ordering_on` / `block_ordering_on` for `list` and `search`.
- Snake-case context helpers and body-value helpers.
- Snake-case alias variants in context, with tests.
- Tests for `auto_relation_id_mapping` and dependency updates.
- `context.models` exposed to hooks and member routes.
- Documentation tests and additional config-option coverage.

### Changed

- Repository field in `package.json` updated.
- Filterable/orderable field options renamed for clarity
  (`allow_filtering_on` / `allow_ordering_on`).
- BIGINT primary-key conversion handled for relation mapping.

### Fixed

- Flattened field collision when an attribute was also renamed.

## [0.4.2] - 2025-12-02

### Added

- `apialize_context` model_options extraction and merging — per-context
  defaults for all operations, with full test coverage.
- `cancel_operation` now supports a custom `statusCode`.

### Changed

- Removed obsolete test conversion helper scripts.

## [0.3.2] - 2025-11-17

### Added

- `relation_id_mapping` for the `single` operation.
- Reverse foreign-key mapping for UUID `external_id` filters.
- `relation_id_mapping` support for foreign-key external IDs in create / update
  / patch.
- Related-search operation with parent-filter enforcement.
- Snake-case configuration keys for `list` and `search`.
- Array flattening config and `single`-operation flattening support
  (including many-to-many).
- Auto-creation of `include`s derived from flattening configuration.
- Response flattening and subquery-disabling features.
- Input-validation middleware for `create`, `update`, and `patch` (enabled by
  default).

### Changed

- Unified CRUD operations under a shared handler.
- Refactored `list` to delegate to `search` logic.
- Standardized query-parameter and body keys for filtering and ordering.
- Expanded FK-mapping and association test coverage.
- Bulk-create response shape refactored; single-flattening tests added.
- Comment and formatting cleanup in `single` processor.

### Fixed

- Middleware execution order for nested routes.

## [0.1.11] - 2025-10-24

### Added

- `member_routes` support for `single()` with related tests.
- Bulk-create support in the `create` helper.
- Context helper functions for query control.
- Advanced filtering and search support (`search` operation foundation).
- Array `pre` / `post` hooks for all operations.
- Pre/post hooks and request context for CRUD operations.
- Multi-column text filtering for `list`.
- Filtering on attributes of included models.
- `id_mapping` for default ordering and response normalization.
- `modelOptions.scopes` support across all operations.

### Changed

- Updated package metadata and keywords.
- Improved single-model query-option merging.
- Standardized code style and documentation.
- Multi-column filter now uses configured fields.
- Defer response sending in `single.js` until after hooks have run.

### Fixed

- Post-hook mutations now persist into the response payload.
- Removed duplicate `id` field from `list` responses.
- Normalized id field with `id_mapping` in `single.js`.

## [0.1.0] - 2025-09-29

### Added

- Initial release: `list`, `single`, `create`, `update`, `patch`, `destroy`,
  and the unified `crud` helper.
- `id_mapping` option and additional `list()` options.
- Related-models support and updated response shapes.
- Recursive nested related routes in `single()`.
- Bulk delete for related collections.

[Unreleased]: https://github.com/andrewsinnovations/apialize/compare/v0.6.1...HEAD
[0.6.1]: https://github.com/andrewsinnovations/apialize/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/andrewsinnovations/apialize/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/andrewsinnovations/apialize/compare/v0.4.13...v0.5.0
[0.4.13]: https://github.com/andrewsinnovations/apialize/compare/v0.4.11...v0.4.13
[0.4.11]: https://github.com/andrewsinnovations/apialize/compare/v0.4.10...v0.4.11
[0.4.10]: https://github.com/andrewsinnovations/apialize/compare/v0.4.5...v0.4.10
[0.4.5]: https://github.com/andrewsinnovations/apialize/compare/v0.4.2...v0.4.5
[0.4.2]: https://github.com/andrewsinnovations/apialize/compare/v0.3.2...v0.4.2
[0.3.2]: https://github.com/andrewsinnovations/apialize/compare/v0.1.11...v0.3.2
[0.1.11]: https://github.com/andrewsinnovations/apialize/compare/v0.1.0...v0.1.11
[0.1.0]: https://github.com/andrewsinnovations/apialize/releases/tag/v0.1.0
