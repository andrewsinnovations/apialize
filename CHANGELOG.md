# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> History prior to 0.4.13 was reconstructed from the git log. Patch versions
> that were published but did not appear as explicit version-bump commits
> (for example, several points between 0.1.11 → 0.3.2, 0.4.5 → 0.4.10, and
> 0.4.11 → 0.4.13) are rolled into the surrounding visible release.

## [0.10.0] - 2026-12-06

### Breaking

- **`pre` and `post` hooks accumulate across configuration levels,** like
  `middleware`. A hook set on a model, a named context or the call site used to
  replace hooks from less specific levels, so adding a logging hook at a route
  silently dropped a tenant filter set in the model's `apialize.default`. Every
  level's hooks now run, least specific first. `pre: []` no longer switches
  inherited hooks off; check the request in the hook instead. `crud` now passes
  its `pre` and `post` to every operation (they were ignored), and a related
  route's `perOperation` hooks run after its `options` hooks instead of
  replacing them. See
  [Middleware and Hooks Accumulate](documentation/hooks.md#middleware-and-hooks-accumulate).

### Deprecated

- **`context.preResult` is now `context.lastPreResult`.** The old name still
  works as an alias and logs a deprecation warning the first time it is read.
  Because hooks now accumulate, the last pre hook may come from another
  configuration level; use `context.allPreResults` to find an earlier hook's
  value.

### Added

- **Multi-tenancy guide.** [Multi-Tenancy](documentation/multiTenancy.md)
  describes the recommended setup (middleware with `applyWhere` and
  `setValue`), the order in which configuration layers combine, what not to use
  for tenancy, and how Sequelize merges scope conditions.

- **`context.allPreResults`:** every pre hook's return value, in the order the
  hooks ran, one entry per hook. See
  [Multiple Hooks](documentation/hooks.md#multiple-hooks).

### Fixed

- **Tenant and scope conditions could be replaced, exposing other tenants'
  records.** Where conditions from every source are now ANDed, so none can be
  replaced or widened by another:
  - On `list` and `search`, `modelOptions.where` dropped every
    `applyWhere` condition (they were ignored when merging), and an
    `applyWhere(..., { mode: 'fallback' })` on the same field replaced
    `modelOptions.where`.
  - On a `list` or `search` with `flattening`, any client filter dropped the
    `applyWhere` conditions.
  - Sequelize 6 lets a query's condition replace a scope's condition on the
    same field. A client filter such as `?tenant_id=2`, or an `applyWhere`
    fallback, replaced the condition of a model's `defaultScope` or a
    `modelOptions.scopes` scope. Apialize now ANDs scope conditions with the
    query on every query it runs.

## [0.9.0] - 2026-12-02

### Breaking

- **Response keys are camelCase.** There is no fallback: a client reading the old
  keys must be updated.

  | Before                                                      | Now                       |
  | ----------------------------------------------------------- | ------------------------- |
  | `meta.paging.total_pages`                                   | `meta.paging.totalPages`  |
  | `meta.ordering[].order_by`                                  | `meta.ordering[].orderBy` |
  | `confirm_required` (related bulk delete without `?confirm`) | `confirmRequired`         |

  Filter operators echoed back in `meta.filtering` (`metaShowFilters`) are also
  reported under their camelCase names, whichever spelling the request used.

  This is the same object your own code sees before it is sent: `post` hooks
  (`context.payload`), `serialize` and anything else that reads the response
  payload gets the camelCase keys too. A hook that reads
  `context.payload.meta.paging.total_pages` now reads `undefined`; read
  `context.payload.meta.paging.totalPages` instead.
  The generated OpenAPI document describes the new keys (and now documents
  `meta.paging` as `page`, `size`, `totalPages`, `count`, which is what responses
  have always carried — it previously listed a `page_size` key that never
  existed).

- **Generated OpenAPI operationIds for actions are camelCase.** They were the
  only snake_case ids in the document (`action_post_Order_id_pay`); they now
  follow the same form as every other operation (`listOrder`, `createOrder`):
  `action` + method + resource + each path segment.

  | Action                     | Before                     | Now                     |
  | -------------------------- | -------------------------- | ----------------------- |
  | `POST /:id/pay` on `Order` | `action_post_Order_id_pay` | `actionPostOrderIdPay`  |
  | `POST /import` on `Order`  | `action_post_Order_import` | `actionPostOrderImport` |
  | `GET /` on `Order`         | `action_get_Order_root`    | `actionGetOrderRoot`    |

  Clients generated from the document (openapi-generator, GPT actions, and
  similar) name their methods after operationIds, so regenerate them. Anything
  that looks up an operation by id must use the new id.

- **Create, update and patch reject values that do not fit the column's type.**
  Values the database used to accept quietly now receive a 400
  `VALIDATION_FAILED` naming the field: a string over its declared length (255
  for a plain `STRING`), `"yes"` for a `BOOLEAN`, a date that is not ISO 8601
  or not a real date, an integer outside its type's range, an invalid `UUID`,
  `TIME` or `ENUM` value. A client sending such values must be corrected, or the
  check turned off with `validate: false`. See
  [Data Type Validation](documentation/dataTypeValidation.md).

- **`applyWhereIfNotExists` is removed**, along with its deprecated
  `apply_where_if_not_exists` alias. Use `applyWhere(where, { mode: 'fallback' })`,
  which behaves the same. It was unsafe for access control without saying so:
  on single, update, patch and delete, query parameters were copied into the
  where clause before middleware and hooks run, so a client sending
  `?organization_id=20` set the key first and the "if not exists" filter was
  skipped, letting them read, change or delete another organization's
  records. The new mode's name and documentation make plain that the client's
  value wins. For tenant and ownership filters use plain `applyWhere`, which
  now ANDs its conditions in (see below).

- **`context.where` is read-only; changing it throws.** The query is built from
  `req.apialize.options.where`, so a change was silently ignored: a tenant or
  ownership filter written as `context.where = ...` or
  `context.where.organization_id = ...` in a hook protected nothing, and a
  delete went ahead on records it was meant to exclude. Now assigning it,
  setting or deleting a key, or changing a nested object or array throws, on
  every operation. Use `context.applyWhere()` (or `replaceWhere` /
  `removeWhere`). Reading, copying and passing it to Sequelize are unchanged,
  and it is typed `readonly` in `index.d.ts`. In delete `pre` hooks it now
  includes `modelOptions.where`, matching the query that runs.

- **`applyWhere` ANDs by default, and there is no `'replace'`.** A second
  `applyWhere` on the same key used to replace the first; now both apply
  (`applyWhere({ status: 'active' }); applyWhere({ status: 'archived' })`
  matches nothing). This makes the plain call safe for tenant and ownership
  filters: a client's `?organization_id=` can no longer replace it. To change a
  condition set with `{ mode: 'fallback' }` or by a query parameter, call
  `removeWhere(key)` and then `applyWhere`. `removeWhere` does not remove
  conditions added in the default mode; only `replaceWhere` does.

- **`applyOptions({ where })` and `applyScope` / `applyScopes` AND their where
  in.** They used to merge it key by key, which replaced a condition under the
  same key and dropped symbol keys such as `Op.and`, `Op.or` and `Op.in`
  conditions, erasing a tenant filter applied earlier.

- **POST, PUT and PATCH ignore query parameters.** Create, update, patch, and
  member routes and actions using these methods, no longer copy query
  parameters into the where clause. `PUT /items/1?user_id=1` used to update
  item 1 only if its `user_id` was 1; it now updates it whatever its
  `user_id`. These writes take their input from the body only. Restrict which
  records can be changed with `applyWhere` or `modelOptions.where`.

- **Query parameters on single and delete are checked.** A column that does
  not exist is now a 400 `INVALID_QUERY` (it was a 500), and
  `allowFilteringOn` / `blockFilteringOn`, if set, apply (see Added), also on
  `GET` / `DELETE` member routes and `HEAD`. A list set as a `createApialize`
  default now applies to these operations too.

- **Update and patch return 404 when the write would move the record out of
  the request's where clause**, and roll the write back. The where built from
  `applyWhere` and `modelOptions.where` is checked again after the save, so a
  body cannot move a record to another tenant. Update already did this for
  plain `key: value` conditions, but not for operators or conditions under
  `Op.and`; patch never did.

- **List and search filters match what the documentation says.** See
  [How Values Are Matched](documentation/filtering.md#how-values-are-matched).
  - `?field=value` (and `{ "field": "value" }` in search) on a text column is
    now an exact, case-sensitive match. It was a case-insensitive `LIKE`, so
    `?name=alpha` also matched `Alpha`, and `_` and `%` in the value were
    wildcards (`?sku=AB_1` matched `ABX1`). Use `:ieq` for a case-insensitive
    match.
  - `:ieq` is now `LOWER(column) = LOWER(value)`. It was an unescaped `LIKE`
    with the same wildcard problem.
  - An unknown operator is a 400 `INVALID_QUERY`. It was ignored, so a
    misspelled `?price:greaterThan=10` returned every record.
  - On SQLite, `contains`, `startsWith`, `endsWith` and their `not` and `i`
    forms now match `_` and `%` literally, and the case-sensitive ones respect
    case. An escaped pattern matched nothing there (SQLite's `LIKE` has no
    default escape character) and `LIKE` ignored case. Postgres and MySQL
    already escaped them.
  - Two exceptions remain. Case-sensitivity follows the database's collation,
    so on MySQL's default collations equality and `contains` still ignore
    case. And filtering a foreign key by its mapped external id
    (`?album_id:contains=...` with relation ID mapping) still uses `LIKE` for
    `ieq` and the text operators; filter on the include path (`album.id`)
    instead. See
    [Relation ID Mapping](documentation/relationIdMapping.md#filter-operators).

- **Related bulk delete now runs hooks, `authorize` and scopes.** Existing
  delete `pre`/`post` hooks also run for `DELETE /parent/:id/<related>`,
  including the dry run; see Fixed.

- **Filters and bulk creates are size-limited by default.** A request over a
  limit is now a 400 where it used to run. Raise a limit, or set it to `0` to
  turn it off, if your clients send larger requests (see Added):
  - search: `and` / `or` nesting deeper than 10 levels;
  - list, search and related bulk delete: more than 500 field comparisons, or
    more than 1000 values in one `in` / `notIn` list or repeated parameter;
  - create: a bulk create of more than 1000 records (`BULK_TOO_LARGE`).

- **Allow and block lists must name fields of the model.** `allowedFields`,
  `blockedFields`, `allowFilteringOn`, `blockFilteringOn`, `allowOrderingOn`
  and `blockOrderingOn` are checked when the route is set up, and a name that
  is not an attribute, database column or alias of the model (or, for
  filtering and ordering lists, a related model path or flattened field)
  throws. A misspelled entry such as `blockedFields: ['pasword']` used to block
  nothing without any warning. A flattened field counts only under the name
  clients see (`surname` for `['last_name', 'surname']`), since listing the
  original name blocked nothing. Each alias must also map to a field of the
  model (or a flattened field or related model path), and each flattened
  attribute must be a field of the flattened model. Related model paths are
  not checked. Lists, aliases and flattening set as `createApialize` defaults
  are not checked, since they are shared by every model. See
  [Names Must Be Fields of the Model](documentation/filtering.md#names-must-be-fields-of-the-model).

- **Clients cannot set key fields on create.** A create body that sets the
  primary key or the `idMapping` field is a 400 `FIELD_NOT_ALLOWED`, and nothing
  is created, so a client cannot pick a record's id or claim an external id.
  This applies with or without `allowedFields`. To let clients supply a key,
  name it in the new `allowedClientKeys` option
  (`create(Item, { idMapping: 'external_id', allowedClientKeys: ['external_id'] })`).
  Each name must be a key field of the model, and a key named in
  `allowedFields` without `allowedClientKeys` throws at setup. Hooks can still
  set key fields. See [`allowedClientKeys`](documentation/create.md#allowedclientkeys).

- **`middleware` accumulates across configuration levels.** It used to be
  replaced like any other option, so setting `middleware` on a model or at the
  call site silently dropped middleware set in `createApialize` defaults or a
  less specific block, such as authentication. Each level's middleware now
  runs after the less specific levels': `createApialize` `default`, its
  operation block, the model's `apialize.default`, its operation default, the
  named context, then the call site. `crud(Product)` also no longer drops
  model or instance middleware: `crud` always passed a `middleware` list to each
  operation, even an empty one, which replaced it. Middleware set at a less
  specific level can no longer be removed at a more specific one. See
  [Middleware and Hooks Accumulate](documentation/hooks.md#middleware-and-hooks-accumulate).

- **`relationIdMapping` must be an array.** The docs and type definitions
  also described an object form (`{ category: 'external_id' }`), but it was
  never read: foreign keys were not mapped, and because the option was set,
  `autoRelationIdMapping` was switched off too. A value that is not an array of
  `{ model, idField }` entries now throws when the route is set up, and the
  object form is gone from the docs and types. Use
  `[{ model: Category, idField: 'external_id' }]`.

### Changed

- **camelCase is now the canonical spelling of every apialize option.** Apialize
  configures a JavaScript library, so its options read like JavaScript:
  `defaultPageSize`, not `default_page_size`. The behaviour is identical — these
  names were already what the library used internally; the snake_case spellings
  in the documentation were a second, drifting dialect that sometimes described
  options the runtime did not read at all. Every option, every documentation page,
  every example and every test now uses one spelling.

  ```javascript
  app.use(
    '/items',
    list(Item, {
      defaultPageSize: 25,
      maxPageSize: 200,
      idMapping: 'uuid',
      allowIncludeDeleted: true,
      serializeRecord: (record, context) => ({ id: record.id }),
    }),
  );
  ```

  Renamed, old → new:

  | Deprecated                 | Use                               |
  | -------------------------- | --------------------------------- |
  | `allow_bulk_create`        | `allowBulkCreate`                 |
  | `allow_bulk_delete`        | `allowBulkDelete`                 |
  | `allowed_fields`           | `allowedFields`                   |
  | `allow_filtering`          | `allowFiltering`                  |
  | `allow_filtering_on`       | `allowFilteringOn`                |
  | `allow_force_destroy`      | `allowForceDestroy`               |
  | `allow_include_deleted`    | `allowIncludeDeleted`             |
  | `allow_ordering`           | `allowOrdering`                   |
  | `allow_ordering_on`        | `allowOrderingOn`                 |
  | `apialize_context`         | `apializeContext`                 |
  | `apialize_id`              | `apializeId`                      |
  | `auto_relation_id_mapping` | `autoRelationIdMapping`           |
  | `blocked_fields`           | `blockedFields`                   |
  | `block_filtering_on`       | `blockFilteringOn`                |
  | `block_ordering_on`        | `blockOrderingOn`                 |
  | `default_order_by`         | `defaultOrderBy`                  |
  | `default_order_dir`        | `defaultOrderDir`                 |
  | `default_page_size`        | `defaultPageSize`                 |
  | `disable_subquery`         | `disableSubqueryOnIncludeRequest` |
  | `id_field`                 | `idField`                         |
  | `id_mapping`               | `idMapping`                       |
  | `max_page_size`            | `maxPageSize`                     |
  | `member_routes`            | `memberRoutes`                    |
  | `meta_show_filters`        | `metaShowFilters`                 |
  | `meta_show_ordering`       | `metaShowOrdering`                |
  | `model_options`            | `modelOptions`                    |
  | `orderby`                  | `orderBy`                         |
  | `orderdir`                 | `orderDir`                        |
  | `page_size`                | `pageSize`                        |
  | `param_name`               | `paramName`                       |
  | `pk_field`                 | `pkField`                         |
  | `relation_id_mapping`      | `relationIdMapping`               |
  | `serialize_record`         | `serializeRecord`                 |
  | `status_field`             | `statusField`                     |

  `id_field` and `pk_field` are the keys inside a `relationIdMapping` entry;
  `page_size`, `orderby` and `orderdir` are the `Model.apialize` paging and
  ordering knobs.

- **Documentation pages are named in camelCase**, like the code they describe.
  Update any bookmark or link to the old names:

  | Old                                      | New                                    |
  | ---------------------------------------- | -------------------------------------- |
  | `documentation/context_helpers.md`       | `documentation/contextHelpers.md`      |
  | `documentation/create_apialize.md`       | `documentation/createApialize.md`      |
  | `documentation/model_configuration.md`   | `documentation/modelConfiguration.md`  |
  | `documentation/records_function.md`      | `documentation/recordsFunction.md`     |
  | `documentation/relation_id_mapping.md`   | `documentation/relationIdMapping.md`   |
  | `documentation/single_member_routes.md`  | `documentation/singleMemberRoutes.md`  |
  | `documentation/single_related_models.md` | `documentation/singleRelatedModels.md` |

- **Context helper methods are camelCase.** `context.applyWhere(...)`,
  `context.setValue(...)`, `context.cancelOperation(status, response)` and
  friends. Five of them had no camelCase form at all until now — `setValue`,
  `setMultipleValues`, `removeValue`, `replaceBody`, `cancelOperation` — and
  `applyScope` / `applyScopes` now both expose their camelCase name first. Reading a
  deprecated helper name reports the deprecation once, the same way an option does.

  | Deprecated                  | Use                     |
  | --------------------------- | ----------------------- |
  | `apply_where`               | `applyWhere`            |
  | `apply_multiple_where`      | `applyMultipleWhere`    |
  | `apply_where_if_not_exists` | `applyWhereIfNotExists` |
  | `remove_where`              | `removeWhere`           |
  | `replace_where`             | `replaceWhere`          |
  | `apply_include`             | `applyInclude`          |
  | `apply_options`             | `applyOptions`          |
  | `apply_scope`               | `applyScope`            |
  | `apply_scopes`              | `applyScopes`           |
  | `set_value`                 | `setValue`              |
  | `set_multiple_values`       | `setMultipleValues`     |
  | `remove_value`              | `removeValue`           |
  | `replace_body`              | `replaceBody`           |
  | `cancel_operation`          | `cancelOperation`       |

  The factory follows the same rule: `create_apialize` → `createApialize`.

- **Context properties are camelCase.** A records function reads
  `context.countOnly`, and each `context.ordering` item is `{ orderBy, direction }`.
  `context.model_options` and `context.id_mapping`, already deprecated in the
  types, now also report themselves when read.

  | Deprecated                    | Use                          |
  | ----------------------------- | ---------------------------- |
  | `context.count_only`          | `context.countOnly`          |
  | `context.ordering[].order_by` | `context.ordering[].orderBy` |
  | `context.model_options`       | `context.modelOptions`       |
  | `context.id_mapping`          | `context.idMapping`          |

- **Request names are camelCase**: the `api:*` query parameters, search body
  keys, `ordering` items and filter operators. `api:page`, `api:force`,
  `filtering`, `paging.page`, `paging.size`, `direction`, `and`, `or` and the
  single-word operators (`eq`, `in`, `contains`, `icontains`, …) were already
  camelCase-compatible and are unchanged.

  ```http
  GET /items?api:pageSize=25&api:orderBy=-score&name:startsWith=Ap&api:countOnly=true
  ```

  ```json
  {
    "filtering": { "status": { "notIn": ["archived"] }, "note": { "isEmpty": true } },
    "ordering": [{ "orderBy": "name", "direction": "ASC" }],
    "paging": { "page": 1, "size": 25 },
    "includeDeleted": true,
    "countOnly": false
  }
  ```

  | Deprecated                 | Use                   |
  | -------------------------- | --------------------- |
  | `?api:page_size`           | `?api:pageSize`       |
  | `?api:order_by`            | `?api:orderBy`        |
  | `?api:order_dir`           | `?api:orderDir`       |
  | `?api:count_only`          | `?api:countOnly`      |
  | `?api:include_deleted`     | `?api:includeDeleted` |
  | body `count_only`          | `countOnly`           |
  | body `include_deleted`     | `includeDeleted`      |
  | body `paging.page_size`    | `paging.size`         |
  | `ordering[].order_by`      | `ordering[].orderBy`  |
  | `ordering[].orderby`       | `ordering[].orderBy`  |
  | operator `not_in`          | `notIn`               |
  | operator `not_contains`    | `notContains`         |
  | operator `not_icontains`   | `notIcontains`        |
  | operator `starts_with`     | `startsWith`          |
  | operator `ends_with`       | `endsWith`            |
  | operator `not_starts_with` | `notStartsWith`       |
  | operator `not_ends_with`   | `notEndsWith`         |
  | operator `is_true`         | `isTrue`              |
  | operator `is_false`        | `isFalse`             |
  | operator `is_null`         | `isNull`              |
  | operator `not_null`        | `notNull`             |
  | operator `is_empty`        | `isEmpty`             |
  | operator `not_empty`       | `notEmpty`            |

  Operators are renamed in a search body's `filtering` (including inside
  `and` / `or` branches) and in a list query's `field:operator` keys.

- **`createApialize` is the documented factory name**, and `Model.apialize` knobs
  are read as `pageSize` / `orderBy` / `orderDir`.

### Deprecated

- **Every snake_case option and helper above is deprecated, not removed.** Supply
  one and it still works: it is normalized to its camelCase name before anything
  reads it, and apialize reports the name once per process through the standard
  pino logger at `warn` level (set `APIALIZE_LOG_LEVEL=error` to silence it, or
  route it through your own logger the same way errors are routed). Where one
  object supplies both spellings, the camelCase value wins.

  ```
  [Apialize] The 'default_page_size' option is deprecated, use 'defaultPageSize' instead. Snake_case option names will stop being read in a future release.
  ```

- **Every snake_case request name and context property above is deprecated, not
  removed.** A request that sends one is answered exactly as if it had used the
  camelCase name; the first time each name is seen the process logs one warning
  for it (not one per request), through the same logger. Where a request sends
  both spellings, the camelCase value wins. Deprecated context properties are
  non-enumerable, so they do not appear in `Object.keys`, spreads or JSON.
- **`create_apialize` is deprecated** in favour of `createApialize`. It remains
  exported and reports itself the first time it is called.
- **`field_aliases` is gone from the type declarations.** It was declared but never
  implemented; the implemented option has always been `aliases`.

### Added

- **Size limits on filters and bulk creates**, set per operation or as a
  `createApialize` default. `0` turns a limit off. See
  [Size Limits](documentation/filtering.md#size-limits).

  | Option                | Default | Applies to                        | Over the limit       |
  | --------------------- | ------- | --------------------------------- | -------------------- |
  | `maxFilterDepth`      | `10`    | search                            | 400 `INVALID_QUERY`  |
  | `maxFilterConditions` | `500`   | list, search, related bulk delete | 400 `INVALID_QUERY`  |
  | `maxInListSize`       | `1000`  | list, search, related bulk delete | 400 `INVALID_QUERY`  |
  | `maxBulkCreate`       | `1000`  | create                            | 400 `BULK_TOO_LARGE` |

  A setting that is not a non-negative integer throws at setup.

- **`applyWhere(where, { mode })`** with two modes. `applyMultipleWhere` takes
  the same options.

  | `mode`            | What it does                                                                                               |
  | ----------------- | ---------------------------------------------------------------------------------------------------------- |
  | `'and'` (default) | ANDs the condition in. Nothing applied later (a query parameter, `applyWhere`, `removeWhere`) can widen it |
  | `'fallback'`      | Sets the condition only if its key is not set yet, as `applyWhereIfNotExists` did                          |

  An unknown mode or option throws; `'replace'` throws with a pointer to
  `removeWhere` + `applyWhere`. See
  [Context Helpers](documentation/contextHelpers.md#applyWhere).

- **Related bulk delete takes list's filter syntax.**
  `DELETE /users/1/posts?id:in=4,7,9`, `?created_at:lt=2025-01-01`,
  `?title:icontains=test` and every other
  [filter operator](documentation/filtering.md#filter-operators) select what
  is deleted, checked against `allowFilteringOn` / `blockFilteringOn` and
  resolved through `aliases`, and matched as list now matches them (see
  Breaking). It adds rules of its own, since a filter that matched too much
  would delete records: a value of the wrong type (`views:gt=abc`) is a 400,
  a repeated parameter means `in`, only the model's own columns can be
  filtered, and exactly the ids the request matched (and reports) are
  deleted. See
  [Bulk Delete](documentation/singleRelatedModels.md#choosing-what-to-delete).

- **`allowFilteringOn` / `blockFilteringOn` on single and delete**, including
  related bulk delete and `GET` / `DELETE` member routes. These operations
  copy query parameters into the where clause; those client filters are now
  checked against the same lists as list and search filters. A column is
  matched under its attribute name, database column and alias. See
  [Query parameter filters](documentation/filtering.md#query-parameter-filters-on-single-and-delete).

- **`formatError` option** on every operation, action, member route and
  `createApialize` (including a top-level shortcut). It is called as
  `formatError(error, req, context)` for every error response apialize sends,
  with a stable `error.code` (`NOT_FOUND`, `FORBIDDEN`, `FIELD_NOT_ALLOWED`,
  `RELATION_NOT_FOUND`, `VALIDATION_FAILED`, `EMPTY_BODY`, `INVALID_BODY`,
  `BULK_NOT_ALLOWED`, `INVALID_QUERY`, `INVALID_STATE`, `BAD_REQUEST`,
  `INTERNAL`), the status and the real, unmasked message, plus where they apply
  the `field`, the rejected `value`, the `reason` behind an `INVALID_QUERY`,
  validation `details` and the thrown error as `cause`. A returned string
  replaces the `error` text, an object replaces the body, a returned `Error` is
  logged and passed unchanged to Express's `next` for the application's error
  middleware, and `undefined` keeps the default. What it returns is used
  regardless of `NODE_ENV`; without it, the existing development/production
  masking is unchanged. See `documentation/errorResponses.md`.
- **`relationNotFound` option** for create, update and patch: a per-field error
  message returned (400) when a foreign key value does not resolve to a related
  record, replacing the default `Related record not found for ...` text. Keys may
  be the database column or its external alias; each entry is a string or a
  function `(value, field, req, context)` returning one (sync or async).

  ```javascript
  create(Project, {
    relationNotFound: {
      project_type_id: 'Invalid project type supplied.',
      owner_id: value => `No user found with id '${value}'.`,
    },
  });
  ```

- **`src/optionAliases.js`** holds the one copy of the rename table. Option
  normalization happens at the merge choke point (`mergeModelAndUserOptions`) and
  in the nested `related` / `memberRoutes` / `actions` blocks, so a deprecated
  name is understood in every place an option can be written — call site,
  `createApialize` block, `Model.options.apialize`, and per-operation overrides —
  and nowhere else in the library reads a snake_case name.
- **Deprecation warnings are testable:** `logger.warnOnce(key, message)`, with
  `setWarningObserver()` and `resetWarnings()` for tests.
- **`src/requestAliases.js`** holds the request-side rename tables (query
  parameters, search body, paging, ordering, filter operators). Every search body
  is normalized once at the top of the search pipeline, and list queries before
  they are converted into one, so nothing downstream reads a snake_case request
  name. It also provides `defineDeprecatedProperty` for the context aliases.
- **Compatibility suites in `__tests__/deprecated/`** drive every deprecated
  name through a real request, so the legacy spellings cannot rot silently:
  `options.test.js` (options, helpers, model knobs, relation id mapping keys),
  `requestNames.test.js` (query parameters, search body, paging, ordering, every
  filter operator), `contextNames.test.js` (every deprecated context property,
  in the pre and post hooks of every operation) and `createApialize.test.js`
  (the factory). They capture the warnings they trigger rather than writing them
  to stderr. `usageGuard.test.js` fails the suite if a deprecated name appears in
  any test outside that folder; its list of names is read from the rename tables
  in `src`, so it covers names deprecated later without changes.

### Fixed

- **A failed parent lookup on a related route was treated as a missing
  parent.** With a parent `idMapping`, a database error while looking up the
  parent answered a related list with an empty 200 and made a related bulk
  delete delete nothing, hiding the failure. It is now a 500.

- **String length limits counted UTF-16 units.** An emoji counted as two
  characters, so `STRING(5)` refused five emoji. Length is now counted in
  characters, as the database counts it.

- **`list` left `req.body` rewritten when its query failed.** It is now
  restored on every path, so error handlers see the original body.

- **Development logging printed the request body.** With
  `NODE_ENV=development`, a rejected search logged the whole body, which can
  carry passwords or tokens. Only the reason and URL are logged now.

- **A `"__proto__"` key in a JSON body replaced the prototype of
  `req.apialize.values`.** `__proto__`, `constructor` and `prototype` keys are
  no longer copied into the values.

- **Related routes ignored `createApialize` defaults.** Routes from a
  `single`'s `related` entries were built without the instance configuration,
  so `apialize.single(User, { related: [...] })` ran none of the instance's
  `middleware` and none of its other defaults (such as the request size limits)
  on them. They now get the instance defaults like every other route.

- **Related bulk delete ignored `authorize`, scopes and hooks.**
  `DELETE /parent/:id/<related>` (with `allowBulkDelete`) queried and deleted
  directly, so `authorize: () => false` still deleted every record, model
  `scopes` and `modelOptions.where` were not applied, and `pre`/`post` hooks,
  the transaction and `formatError` were skipped. It now runs through the same
  operation handler as the member `DELETE`; the dry run is gated by `authorize`
  too. Hooks can tell the requests apart with `context.bulk`, `context.dryRun`
  and `context.ids`.

- **`DELETE /:id` ignored `modelOptions.where`.** A record outside the
  configured where was deleted. It is now combined with the request's filters
  using AND, so a record outside it returns 404, and a query parameter can
  narrow the configured where but not override it. Bulk delete does the same.

- **A query parameter could override `modelOptions.where` on single, `HEAD`,
  update, patch and member routes.** (Update and patch now ignore query
  parameters altogether; see Breaking.) With `modelOptions: { where: { status:
'draft' } }`, `PUT /items/2?status=published` changed a published record.
  The configured where is now ANDed with the request's filters everywhere.

- **Patch with no updatable fields ignored the request's filters.** Its
  existence check looked the record up by id alone, so `PATCH /items/2 {}`
  answered 200 for a record outside a tenant filter. It now applies them.

- **Patch could move a record out of a tenant or ownership filter** by
  changing the filtered column in the body. See Breaking.

- **`HEAD` answered 500 for a bad query parameter.** It now answers 400.

- **A deeply nested search filter answered 500.** The filter was read
  recursively, so a body of a few thousand nested `and` groups (about 30 KB)
  overflowed the stack. It is now checked first, without recursion, and
  answers 400 (see `maxFilterDepth`).

- **Written values are checked against every common column type, and converted
  where the intent is clear.** Create, update and patch only checked `INTEGER`,
  `DECIMAL` and `FLOAT` columns; other types reached the database unchecked, so
  SQLite stored anything, MySQL converted silently and Postgres responded
  with a 500 error. All integer and floating-point types, `BOOLEAN`, `STRING` /
  `CHAR`, `TEXT`, `CITEXT`, `DATE`, `DATEONLY`, `TIME`, `UUID` and `ENUM` are now
  checked (the newly rejected values are listed under Breaking). Numeric
  strings such as `"5"` are now accepted for numeric columns and saved as
  numbers (`DECIMAL` keeps them as exact strings, as does `BIGINT` beyond
  `Number.MAX_SAFE_INTEGER`), numbers are accepted for string columns and saved
  as strings, and `"true"` / `"false"` / `"1"` / `"0"` are accepted for
  `BOOLEAN`. The checks run after `pre` hooks, so values set with
  `context.setValue()` are checked and converted too. See
  [Data Type Validation](documentation/dataTypeValidation.md).
- **Every error response now ends the operation.** Not-found, action rejections
  and cancellations already rolled back the transaction and skipped `post`
  hooks, but the other 400s did not: fields rejected by `allowedFields` /
  `blockedFields`, failed validation, unknown related ids and malformed bodies
  sent their response and then still ran `post` hooks and committed whatever
  `pre` hooks had written. They now roll back and stop like the rest.
- **Create and patch no longer write a record after rejecting it.** When the
  built-in type checks or Sequelize validation failed, create and patch sent the
  400 response but then carried on and saved the invalid data. They now stop
  once the 400 is sent. An unexpected error during validation now reaches the
  error handler (500) instead of leaving the request without a response.
- `field_aliases` is no longer mentioned in the `aliases` type documentation.
- **The type smoke test now checks the Express types and `index.d.ts` itself.**
  `index.d.ts` imports `Request`, `Response` and friends from `express`; the
  smoke fixture's own `@types/express` sat in its own `node_modules`, out of
  reach of the root-level `index.d.ts`, so those imports silently resolved to
  `any`, and `skipLibCheck` hid the resulting error. Misuse of `context.req`,
  `context.res` or middleware signatures could not fail the check. `@types/express`
  and `@types/node` are now root dev dependencies and `skipLibCheck` is off, so
  the check type-checks the declarations themselves as well as their use. This
  affects only the repository's own check: the published `index.d.ts` is
  unchanged and still needs `@types/express` installed by the consumer, as before.

### Development

- **Duplicated helpers consolidated.** `ValidationError`, `findRelationMapping`,
  `getOwnershipWhere`, `getIncludesFromContext`, `logBadRequest`, `hasOwn` and
  the deprecation warning each have one shared implementation. The records
  function's field checks are renamed `checkProviderFiltering` /
  `checkProviderOrdering`, since they did a different job from the request
  name normalizers they shared a name with. No behavior change.

- **`npm test` runs the type smoke check first** (`npm run test:types`, which is
  `tsc --project typeTests/tsconfig.json`), then the Jest suite. The fixture no
  longer has its own `package.json`; it uses the root `typescript`,
  `@types/express` and `@types/node`, so there is no separate install step.
- **Every file name is camelCase.** Test files, test fixtures and the type
  fixture folder used a mix of kebab-case and snake_case
  (`vrm-application.test.js`, `null_empty_filters.test.js`,
  `fixtures/sqljs-test-helper.js`, `type-tests/`); they are now
  `vrmApplication.test.js`, `nullEmptyFilters.test.js`,
  `fixtures/sqljsTestHelper.js` and `typeTests/`. Dot-separated names
  (`list.maxPageSize.test.js`) keep their dots. The renames were made with
  `git mv`, so history follows each file.

### What did not change

- Database column names, including Sequelize `underscored: true` naming.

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
  [documentation/recordsFunction.md](documentation/recordsFunction.md).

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
  See [documentation/contextHelpers.md](./documentation/contextHelpers.md).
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
  [documentation/createApialize.md](./documentation/createApialize.md).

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
