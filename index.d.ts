// Type definitions for apialize
// Project: https://github.com/andrewsinnovations/apialize

import type { NextFunction, Request, RequestHandler, Response, Router } from 'express';

// ---------------------------------------------------------------------------
// Sequelize model surface
// ---------------------------------------------------------------------------
// Apialize accepts any object that quacks like a Sequelize model. We type it
// loosely so consumers don't have to install Sequelize types if they don't
// use the matching helpers; consumers that do can pass their own model type.

export interface ApializeModel {
  name?: string;
  tableName?: string;
  rawAttributes?: Record<string, unknown>;
  associations?: Record<string, unknown>;
  options?: Record<string, unknown> & {
    paranoid?: boolean;
    timestamps?: boolean;
    apialize?: ApializeModelDefaults;
  };
  // Methods used by apialize at runtime.
  findOne?(...args: unknown[]): Promise<unknown>;
  findAndCountAll?(...args: unknown[]): Promise<unknown>;
  count?(...args: unknown[]): Promise<number>;
  create?(...args: unknown[]): Promise<unknown>;
  bulkCreate?(...args: unknown[]): Promise<unknown>;
  update?(...args: unknown[]): Promise<unknown>;
  destroy?(...args: unknown[]): Promise<number>;
  scope?(...args: unknown[]): ApializeModel;
  schema?(...args: unknown[]): ApializeModel;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Hook context
// ---------------------------------------------------------------------------

/**
 * Options for `applyWhere` / `applyMultipleWhere`.
 * - `'and'` (default): the condition is ANDed in and nothing applied later (a
 *   query parameter, another `applyWhere`, `removeWhere`) can widen it. Use it
 *   for tenant and ownership filters.
 * - `'fallback'`: the condition is set only if its key is not set yet. A
 *   client's query parameter on a column it may filter wins over it.
 */
export interface ApplyWhereOptions {
  mode?: 'and' | 'fallback';
}

export interface ApializeContext<TModel extends ApializeModel = ApializeModel> {
  req: Request;
  request: Request;
  res: Response;
  model: TModel;
  options: Record<string, unknown>;
  modelOptions: Record<string, unknown>;
  /** @deprecated Use `modelOptions` instead. */
  model_options: Record<string, unknown>;
  idMapping: string;
  /** @deprecated Use `idMapping` instead. */
  id_mapping: string;
  /** The operation that produced this context (e.g. `'list'`, `'create'`). */
  operationType?: OperationType;
  transaction: unknown;
  /**
   * Every pre hook's return value, in the order the hooks ran (one entry per
   * hook, `undefined` for a hook that returned nothing).
   */
  allPreResults: unknown[];
  /** What the last pre hook returned (`undefined` if it returned nothing). */
  lastPreResult: unknown;
  /** @deprecated Use `lastPreResult` instead. */
  preResult: unknown;
  payload: unknown;
  /**
   * The WHERE clause a destroy runs with. Read-only: assigning it throws. Use
   * `applyWhere`, `replaceWhere` or `removeWhere` to change the query.
   */
  readonly where?: Record<string | symbol, unknown>;
  /** The loaded record on a resource `action` (undefined for collection actions). */
  record?: unknown;
  apialize?: ApializeRequestContext;
  /** Set when `cancelOperation` was called from a hook. */
  _cancelled?: boolean;
  /** Convenience helpers attached during request handling. */
  applyWhere?(where: Record<string, unknown>, options?: ApplyWhereOptions): void;
  applyMultipleWhere?(
    whereConditions: Array<Record<string, unknown>>,
    options?: ApplyWhereOptions,
  ): void;
  removeWhere?(keysToRemove: string | string[]): void;
  replaceWhere?(newWhere: Record<string, unknown>): void;
  applyInclude?(include: unknown): unknown;
  applyOptions?(options: Record<string, unknown>): Record<string, unknown>;
  applyScope?(scope: unknown, ...scopeArgs: unknown[]): void;
  applyScopes?(scopes: unknown[]): void;
  setValue?(name: string, value: unknown): void;
  setMultipleValues?(values: Record<string, unknown>): void;
  removeValue?(keysToRemove: string | string[]): void;
  replaceBody?(newBody: unknown): void;
  cancelOperation?(statusCode?: number, response?: unknown): unknown;

  /** @deprecated Use `applyWhere` instead. Snake_case helpers are still attached. */
  apply_where?(where: Record<string, unknown>, options?: ApplyWhereOptions): void;
  /** @deprecated Use `applyMultipleWhere` instead. */
  apply_multiple_where?(
    whereConditions: Array<Record<string, unknown>>,
    options?: ApplyWhereOptions,
  ): void;
  /** @deprecated Use `removeWhere` instead. */
  remove_where?(keysToRemove: string | string[]): void;
  /** @deprecated Use `replaceWhere` instead. */
  replace_where?(newWhere: Record<string, unknown>): void;
  /** @deprecated Use `applyInclude` instead. */
  apply_include?(include: unknown): unknown;
  /** @deprecated Use `applyOptions` instead. */
  apply_options?(options: Record<string, unknown>): Record<string, unknown>;
  /** @deprecated Use `applyScope` instead. */
  apply_scope?(scope: unknown, ...scopeArgs: unknown[]): void;
  /** @deprecated Use `applyScopes` instead. */
  apply_scopes?(scopes: unknown[]): void;
  /** @deprecated Use `setValue` instead. */
  set_value?(name: string, value: unknown): void;
  /** @deprecated Use `setMultipleValues` instead. */
  set_multiple_values?(values: Record<string, unknown>): void;
  /** @deprecated Use `removeValue` instead. */
  remove_value?(keysToRemove: string | string[]): void;
  /** @deprecated Use `replaceBody` instead. */
  replace_body?(newBody: unknown): void;
  /** @deprecated Use `cancelOperation` instead. */
  cancel_operation?(statusCode?: number, response?: unknown): unknown;
  [key: string]: unknown;
}

export type ApializeHook<TModel extends ApializeModel = ApializeModel> = (
  context: ApializeContext<TModel>,
) => unknown | Promise<unknown>;

/**
 * A `list`/`search` records function, supplied in place of a model. Receives
 * the operation context — the same object an `action` handler gets, extended
 * with the resolved request intent — and returns the records the query would
 * have produced. Returning `{ rows, count }` reports an unpaged total for a
 * function that pages server-side.
 */
export type ApializeRecordsFunction = (
  context: ApializeRecordsContext,
) =>
  | unknown[]
  | { rows: unknown[]; count?: number }
  | void
  | Promise<unknown[] | { rows: unknown[]; count?: number } | void>;

/** One resolved ordering entry handed to a records function. */
export interface ApializeOrderingItem {
  orderBy: string;
  direction: 'ASC' | 'DESC';
  /** @deprecated Use `orderBy` instead. */
  readonly order_by: string;
}

/** The context passed to a records function. */
export interface ApializeRecordsContext extends ApializeContext<ApializeModel> {
  /** No model backs this endpoint. */
  model: any;
  /** The requested filters, alias-resolved. */
  filtering: Record<string, unknown>;
  /** The requested ordering, defaults applied. */
  ordering: ApializeOrderingItem[];
  /** The resolved paging window. */
  paging: { page: number; size: number; limit?: number; offset?: number };
  /** True when only a count was requested (`api:countOnly` / `countOnly`). */
  countOnly: boolean;
  /** @deprecated Use `countOnly` instead. */
  count_only: boolean;
}

export type ApializeHookList<TModel extends ApializeModel = ApializeModel> =
  ApializeHook<TModel> | ApializeHook<TModel>[];

// ---------------------------------------------------------------------------
// Error handler
// ---------------------------------------------------------------------------

/** Contextual details passed to an error handler. */
export interface ApializeErrorInfo {
  /** The operation that threw (e.g. `'create'`, `'list'`). */
  operation?: OperationType;
  /** Where within the operation the error originated (e.g. `'HEAD'`). */
  source?: string;
  req?: Request;
  res?: Response;
  [key: string]: unknown;
}

/**
 * Called whenever an operation throws. Defaults to a pino-backed logger that
 * writes the error to stderr.
 */
export type ApializeErrorHandler = (error: unknown, info: ApializeErrorInfo) => void;

/** Codes apialize gives its error responses; see `formatError`. */
export type ApializeErrorCode =
  | 'BAD_REQUEST'
  | 'INTERNAL'
  | 'NOT_FOUND'
  | 'FORBIDDEN'
  | 'FIELD_NOT_ALLOWED'
  | 'RELATION_NOT_FOUND'
  | 'VALIDATION_FAILED'
  | 'EMPTY_BODY'
  | 'INVALID_BODY'
  | 'BULK_NOT_ALLOWED'
  | 'BULK_TOO_LARGE'
  | 'INVALID_QUERY'
  | 'INVALID_STATE';

/** The error description passed to `formatError`. */
export interface ApializeFormattedError {
  /** HTTP status of the response; `formatError` cannot change it. */
  status: number;
  code: ApializeErrorCode;
  /** The real message, never masked by environment. */
  message: string;
  /** The field the error concerns, where there is one. */
  field?: string;
  /** The rejected value (`RELATION_NOT_FOUND`, `INVALID_STATE`, a data type `VALIDATION_FAILED`). */
  value?: unknown;
  /** The specific problem behind an `INVALID_QUERY`. */
  reason?: string;
  /** Per-field validation failures (`VALIDATION_FAILED`). */
  details?: unknown;
  /** The operation that produced the error. */
  operation?: string;
  /** The original thrown error, for `INTERNAL` and other thrown errors. */
  cause?: unknown;
}

/**
 * Shapes every error response. A string replaces the `error` text of the
 * default body, an `Error` is logged and passed unchanged to Express's `next`
 * (the application's error middleware responds), any other object replaces
 * the whole body, and `undefined` keeps the default (masked outside
 * `NODE_ENV=development` for unexpected errors). What it returns is used in
 * every environment. `context` is the operation context where one exists,
 * `req.apialize` on member routes, and `undefined` for errors thrown out of an
 * operation. An error inside an operation ends it: the transaction is rolled
 * back after `formatError` runs, and post hooks do not run.
 */
export type ApializeFormatErrorResult = string | Error | Record<string, unknown> | undefined | null;

export type ApializeFormatError<TModel extends ApializeModel = ApializeModel> = (
  error: ApializeFormattedError,
  req: Request,
  context: ApializeContext<TModel> | undefined,
) => ApializeFormatErrorResult | Promise<ApializeFormatErrorResult>;

/**
 * Custom response serializer. Receives the request and the operation context
 * (with `context.payload` holding the default envelope) and returns the object
 * that becomes the response body. When omitted, the endpoint's default
 * envelope is returned unchanged.
 */
export type ApializeSerializer<TModel extends ApializeModel = ApializeModel> = (
  req: Request,
  context: ApializeContext<TModel>,
) => unknown | Promise<unknown>;

/**
 * Per-record serializer. Applied to each row of `data` for list/search and to
 * the `record` for single, replacing each record with the returned object.
 * The envelope is left intact — use `serialize` to reshape the envelope.
 */
export type ApializeRecordSerializer<TModel extends ApializeModel = ApializeModel> = (
  record: any,
  context: ApializeContext<TModel>,
) => unknown | Promise<unknown>;

/**
 * Authorization gate. Receives `(req, context)` and returns whether the call is
 * allowed. Runs before pre hooks and any query; a falsy return responds 403.
 */
export type ApializeAuthorize<TModel extends ApializeModel = ApializeModel> = (
  req: Request,
  context: ApializeContext<TModel>,
) => boolean | Promise<boolean>;

// ---------------------------------------------------------------------------
// Per-operation options
// ---------------------------------------------------------------------------

export interface ApializeBaseOptions<TModel extends ApializeModel = ApializeModel> {
  /**
   * Express middleware run before this operation, after `req.apialize` is set
   * up and before `authorize` and the hooks. Accumulates across configuration
   * levels: `createApialize` defaults, then model configuration, then the call
   * site all run, in that order.
   */
  middleware?: RequestHandler[];
  /**
   * Called when the operation throws. Defaults to a pino-backed logger that
   * writes the error to stderr.
   */
  error?: ApializeErrorHandler;
  /**
   * Shapes every error response this operation sends. When set, what it
   * returns is used regardless of `NODE_ENV`: a string or object is sent, an
   * `Error` is handed to Express's `next`, and `undefined` keeps the default
   * response.
   */
  formatError?: ApializeFormatError<TModel>;
  /**
   * Custom response serializer. Receives `(req, context)` and returns the
   * object used as the response body, replacing the default envelope.
   */
  serialize?: ApializeSerializer<TModel>;
  /**
   * Per-record serializer applied to each row (list/search) or the record
   * (single), receiving `(record, context)`. Runs before `serialize` and
   * leaves the envelope shape intact.
   */
  serializeRecord?: ApializeRecordSerializer<TModel>;
  /** @deprecated Use `serializeRecord` instead. Snake_case names are still accepted. */
  serialize_record?: ApializeRecordSerializer<TModel>;
  /**
   * Authorization gate, `(req, context) => boolean`. Runs before pre hooks and
   * any query; a falsy return responds 403 Forbidden and stops the operation.
   */
  authorize?: ApializeAuthorize<TModel>;
  /**
   * Pre-hook (or array of hooks) executed inside the transaction. Accumulates
   * across configuration levels like `middleware`.
   */
  pre?: ApializeHookList<TModel>;
  /**
   * Post-hook (or array of hooks) executed inside the transaction. Accumulates
   * across configuration levels like `middleware`.
   */
  post?: ApializeHookList<TModel>;
  /** Maps an external API field name → internal database column. */
  aliases?: Record<string, string>;
  /** Per-context overrides; pulled from `Model.options.apialize`. */
  apializeContext?: string;
  /** @deprecated Use `apializeContext` instead. Snake_case names are still accepted. */
  apialize_context?: string;
  /** Automatically build `relationIdMapping` from associations. */
  autoRelationIdMapping?: boolean;
  /** @deprecated Use `autoRelationIdMapping` instead. Snake_case names are still accepted. */
  auto_relation_id_mapping?: boolean;
  /**
   * Map relationships to a custom id field on the target model. An entry supplies
   * exactly one of `idField` / `id_field` (and, optionally, one of `pkField` /
   * `pk_field`); the snake_case spellings are the deprecated form.
   */
  relationIdMapping?: RelationIdMappingEntry[];
  /** @deprecated Use `relationIdMapping` instead. Snake_case names are still accepted. */
  relation_id_mapping?: RelationIdMappingEntry[];
  /**
   * Error message returned (400) when a foreign key value does not resolve to a
   * related record, keyed by field name: the database column or its external
   * alias. Each entry is a string or a function returning one. Fields without
   * an entry keep the default message. Create, update and patch only.
   */
  relationNotFound?: Record<string, string | RelationNotFoundMessageFn<TModel>>;
}

/**
 * Builds a `relationNotFound` message from the unresolved value, the field name
 * it was configured under, the request and the operation context (the same one
 * hooks receive, including the transaction). Returning anything but a non-empty
 * string falls back to the default message.
 */
export type RelationNotFoundMessageFn<TModel extends ApializeModel = ApializeModel> = (
  value: unknown,
  field: string,
  req: Request,
  context: ApializeContext<TModel>,
) => string | Promise<string>;

/** One `relationIdMapping` entry: a related model and the columns it maps through. */
export interface RelationIdMappingEntry {
  model: ApializeModel;
  /** External column exposed by the API for this relationship. */
  idField?: string;
  /** @deprecated Use `idField` instead. */
  id_field?: string;
  /** Column on the target model the relationship resolves through. */
  pkField?: string;
  /** @deprecated Use `pkField` instead. */
  pk_field?: string;
}

export interface ListOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  defaultPageSize?: number;
  /** @deprecated Use `defaultPageSize` instead. Snake_case names are still accepted. */
  default_page_size?: number;
  maxPageSize?: number;
  /** @deprecated Use `maxPageSize` instead. Snake_case names are still accepted. */
  max_page_size?: number;
  /**
   * Maximum field comparisons in one request's filters (default 500). More is
   * a 400 `INVALID_QUERY`. `0` means no limit.
   */
  maxFilterConditions?: number;
  /**
   * Maximum values in one `in` / `notIn` list (default 1000). More is a 400
   * `INVALID_QUERY`. `0` means no limit.
   */
  maxInListSize?: number;
  defaultOrderBy?: string;
  /** @deprecated Use `defaultOrderBy` instead. Snake_case names are still accepted. */
  default_order_by?: string;
  defaultOrderDir?: 'ASC' | 'DESC';
  /** @deprecated Use `defaultOrderDir` instead. Snake_case names are still accepted. */
  default_order_dir?: 'ASC' | 'DESC';
  allowFiltering?: boolean;
  /** @deprecated Use `allowFiltering` instead. Snake_case names are still accepted. */
  allow_filtering?: boolean;
  allowOrdering?: boolean;
  /** @deprecated Use `allowOrdering` instead. Snake_case names are still accepted. */
  allow_ordering?: boolean;
  allowFilteringOn?: string[];
  /** @deprecated Use `allowFilteringOn` instead. Snake_case names are still accepted. */
  allow_filtering_on?: string[];
  blockFilteringOn?: string[];
  /** @deprecated Use `blockFilteringOn` instead. Snake_case names are still accepted. */
  block_filtering_on?: string[];
  allowOrderingOn?: string[];
  /** @deprecated Use `allowOrderingOn` instead. Snake_case names are still accepted. */
  allow_ordering_on?: string[];
  blockOrderingOn?: string[];
  /** @deprecated Use `blockOrderingOn` instead. Snake_case names are still accepted. */
  block_ordering_on?: string[];
  metaShowFilters?: boolean;
  /** @deprecated Use `metaShowFilters` instead. Snake_case names are still accepted. */
  meta_show_filters?: boolean;
  metaShowOrdering?: boolean;
  /** @deprecated Use `metaShowOrdering` instead. Snake_case names are still accepted. */
  meta_show_ordering?: boolean;
  disableSubqueryOnIncludeRequest?: boolean;
  /** @deprecated Use `disableSubqueryOnIncludeRequest` instead. Snake_case names are still accepted. */
  disable_subquery?: boolean;
  flattening?: unknown;
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
  /** When the underlying model is `paranoid`, honor `?api:includeDeleted=1`. */
  allowIncludeDeleted?: boolean;
  /** @deprecated Use `allowIncludeDeleted` instead. Snake_case names are still accepted. */
  allow_include_deleted?: boolean;
}

export interface SearchOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ListOptions<TModel> {
  /** Mount path under the router (default `/search`). */
  path?: string;
  /**
   * Maximum nesting of `and` / `or` groups in `filtering` (default 10). Deeper
   * is a 400 `INVALID_QUERY`. `0` means no limit.
   */
  maxFilterDepth?: number;
}

/**
 * Which columns a client may filter on with query parameters on single and
 * delete (including related bulk delete and GET/DELETE member routes), e.g.
 * `GET /items/1?status=draft`. A column given under any of its names
 * (attribute, database column or alias) is matched. An unknown or disallowed
 * column is a 400 `INVALID_QUERY`. POST, PUT and PATCH never read query
 * parameters as conditions.
 */
export interface QueryFilterOptions {
  /** Only these columns may be used as query-parameter filters. */
  allowFilteringOn?: string[];
  /** @deprecated Use `allowFilteringOn` instead. Snake_case names are still accepted. */
  allow_filtering_on?: string[];
  /** These columns may not be used as query-parameter filters. Takes precedence. */
  blockFilteringOn?: string[];
  /** @deprecated Use `blockFilteringOn` instead. Snake_case names are still accepted. */
  block_filtering_on?: string[];
}

export interface SingleOptions<TModel extends ApializeModel = ApializeModel>
  extends ApializeBaseOptions<TModel>, QueryFilterOptions {
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
  paramName?: string;
  /** @deprecated Use `paramName` instead. Snake_case names are still accepted. */
  param_name?: string;
  related?: Array<RelatedConfig | ApializeModel>;
  memberRoutes?: MemberRouteConfig[];
  /** @deprecated Use `memberRoutes` instead. Snake_case names are still accepted. */
  member_routes?: MemberRouteConfig[];
  /**
   * First-class custom verbs mounted under `/:param/<path>` that share the CRUD
   * request lifecycle (authorize, scoped load, transaction, hooks,
   * serialization). Each entry inherits the single's `authorize`/`load`/
   * `idMapping`/`paramName`/`error` unless it overrides them.
   */
  actions?: ActionEntry<TModel>[];
  /** Row-level scoping inherited by `actions` entries that omit their own. */
  load?: ActionLoad<TModel>;
  flattening?: unknown;
  /** When the underlying model is `paranoid`, honor `?api:includeDeleted=1`. */
  allowIncludeDeleted?: boolean;
  /** @deprecated Use `allowIncludeDeleted` instead. Snake_case names are still accepted. */
  allow_include_deleted?: boolean;
}

export interface CreateOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  validate?: boolean;
  allowBulkCreate?: boolean;
  /** @deprecated Use `allowBulkCreate` instead. Snake_case names are still accepted. */
  allow_bulk_create?: boolean;
  /**
   * Maximum records in one bulk create (default 1000). More is a 400
   * `BULK_TOO_LARGE`. `0` means no limit.
   */
  maxBulkCreate?: number;
  /**
   * Key fields (the primary key or the `idMapping` field) clients may set.
   * Any other key field in the body is a 400 `FIELD_NOT_ALLOWED`. Default `[]`.
   */
  allowedClientKeys?: string[];
  allowedFields?: string[];
  /** @deprecated Use `allowedFields` instead. Snake_case names are still accepted. */
  allowed_fields?: string[];
  blockedFields?: string[];
  /** @deprecated Use `blockedFields` instead. Snake_case names are still accepted. */
  blocked_fields?: string[];
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
}

export interface UpdateOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  validate?: boolean;
  allowedFields?: string[];
  /** @deprecated Use `allowedFields` instead. Snake_case names are still accepted. */
  allowed_fields?: string[];
  blockedFields?: string[];
  /** @deprecated Use `blockedFields` instead. Snake_case names are still accepted. */
  blocked_fields?: string[];
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
}

export interface PatchOptions<
  TModel extends ApializeModel = ApializeModel,
> extends UpdateOptions<TModel> {}

export interface DestroyOptions<TModel extends ApializeModel = ApializeModel>
  extends ApializeBaseOptions<TModel>, QueryFilterOptions {
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
  /** When the underlying model is `paranoid`, honor `?api:force=1` for hard delete. */
  allowForceDestroy?: boolean;
  /** @deprecated Use `allowForceDestroy` instead. Snake_case names are still accepted. */
  allow_force_destroy?: boolean;
  /** Related bulk delete: maximum field comparisons in one request (default 500). */
  maxFilterConditions?: number;
  /** Related bulk delete: maximum values in one `in` list or repeated parameter (default 1000). */
  maxInListSize?: number;
}

export interface ModelOptions {
  attributes?: string[];
  fields?: string[];
  include?: unknown;
  where?: Record<string, unknown>;
  scopes?: unknown[];
  schema?: string;
  [key: string]: unknown;
}

// Per-operation/per-context defaults attached to `Model.options.apialize`.
export interface ApializeModelDefaults {
  default?: Record<string, unknown> & {
    modelOptions?: ModelOptions;
    /** @deprecated */ model_options?: ModelOptions;
  };
  list?: ContextScopedOptions;
  search?: ContextScopedOptions;
  single?: ContextScopedOptions;
  create?: ContextScopedOptions;
  update?: ContextScopedOptions;
  patch?: ContextScopedOptions;
  destroy?: ContextScopedOptions;
  apializeId?: string;
  /** @deprecated Use `apializeId` instead. Snake_case names are still accepted. */
  apialize_id?: string;
}

export interface ContextScopedOptions {
  default?: Record<string, unknown> & {
    modelOptions?: ModelOptions;
    /** @deprecated */ model_options?: ModelOptions;
  };
  [contextName: string]: Record<string, unknown> | undefined;
}

// ---------------------------------------------------------------------------
// Related routes / member routes (used by `single`)
// ---------------------------------------------------------------------------

export interface RelatedConfig {
  model: ApializeModel;
  as?: string;
  path?: string;
  through?: ApializeModel | { model: ApializeModel; [key: string]: unknown };
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
  related?: RelatedConfig[];
  [key: string]: unknown;
}

export interface MemberRouteConfig {
  path: string;
  method?:
    'get' | 'post' | 'put' | 'patch' | 'delete' | 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  handler: (context: ApializeContext) => unknown | Promise<unknown>;
  middleware?: RequestHandler[];
  /** Overrides the single's `formatError` for this route. */
  formatError?: ApializeFormatError;
}

export type ActionMethod = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** A value, or a `(ctx) => value` resolver evaluated per request. */
export type ActionLoadValue<T, TModel extends ApializeModel = ApializeModel> =
  T | ((context: ApializeContext<TModel>) => T);

/** Row-level scoping for a resource action's record load. */
export interface ActionLoad<TModel extends ApializeModel = ApializeModel> {
  where?: ActionLoadValue<Record<string, unknown>, TModel>;
  include?: ActionLoadValue<unknown, TModel>;
  attributes?: ActionLoadValue<string[], TModel>;
  /** Issue `SELECT … FOR UPDATE` (transactional actions only). */
  lock?: boolean;
}

/**
 * Options shared by the standalone `action` builder and each `actions` entry
 * on a single. The handler receives the operation context and its return value
 * becomes the response body.
 */
export interface ActionOptionsBase<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  /** HTTP method (case-insensitive). Defaults to `'post'`. */
  method?: ActionMethod | Uppercase<ActionMethod>;
  /** Sub-path mounted on the router, e.g. `'/import'` or `'/:id/pay'`. */
  path: string;
  /** The verb's work; its return value becomes the response body. */
  handler: (context: ApializeContext<TModel>) => unknown | Promise<unknown>;
  /** Explicit opt-out of the authorize requirement. */
  public?: boolean;
  /** Wrap the handler in a managed transaction. Defaults by method. */
  transaction?: boolean;
  idMapping?: string;
  /** @deprecated Use `idMapping` instead. Snake_case names are still accepted. */
  id_mapping?: string;
  /** URL param holding the record id (defaults to the path's param). */
  paramName?: string;
  /** @deprecated Use `paramName` instead. Snake_case names are still accepted. */
  param_name?: string;
  /** Row-level scoping for the record load. */
  load?: ActionLoad<TModel>;
  /** Transition guard: allowed values of `statusField` before the handler. */
  from?: string[];
  /** Transition target written to `statusField` after the handler resolves. */
  to?: string;
  /** Column inspected by `from` and written by `to` (default `'status'`). */
  statusField?: string;
  /** @deprecated Use `statusField` instead. Snake_case names are still accepted. */
  status_field?: string;
}

/** Options for the standalone {@link action} builder. */
export interface ActionOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ActionOptionsBase<TModel> {}

/**
 * A single `actions` entry. Same as {@link ActionOptions} minus `model`;
 * `authorize`, `load`, `idMapping`, `paramName` and `error` are inherited
 * from the parent single when omitted.
 */
export interface ActionEntry<
  TModel extends ApializeModel = ApializeModel,
> extends ActionOptionsBase<TModel> {}

// ---------------------------------------------------------------------------
// Routers returned by every operation builder
// ---------------------------------------------------------------------------

export type OperationType =
  'list' | 'single' | 'search' | 'create' | 'update' | 'patch' | 'destroy' | 'action';

export interface ApializeDescriptor<TModel extends ApializeModel = ApializeModel> {
  model: TModel;
  operationType: OperationType;
  config: Record<string, unknown>;
}

export type ApializeRouter<TModel extends ApializeModel = ApializeModel> = Router & {
  apialize: {
    _descriptor?: ApializeDescriptor<TModel>;
    [key: string]: unknown;
  };
};

// ---------------------------------------------------------------------------
// req.apialize context helpers
// ---------------------------------------------------------------------------

export interface ApializeRequestContext {
  options: {
    where?: Record<string, unknown>;
    include?: unknown;
    attributes?: string[];
    [key: string]: unknown;
  };
  values: Record<string, unknown>;
  body?: unknown;
  applyWhere(where: Record<string, unknown>, options?: ApplyWhereOptions): void;
  applyInclude(include: unknown): unknown;
  applyOptions(options: Record<string, unknown>): Record<string, unknown>;
  setValue(name: string, value: unknown): void;
  setMultipleValues(values: Record<string, unknown>): void;
  cancelOperation(statusCode?: number, response?: unknown): unknown;
  /** @deprecated Use `applyWhere` instead. */
  apply_where?(where: Record<string, unknown>, options?: ApplyWhereOptions): void;
  /** @deprecated Use `applyInclude` instead. */
  apply_include?(include: unknown): unknown;
  /** @deprecated Use `applyOptions` instead. */
  apply_options?(options: Record<string, unknown>): Record<string, unknown>;
  /** @deprecated Use `setValue` instead. */
  set_value?(name: string, value: unknown): void;
  /** @deprecated Use `setMultipleValues` instead. */
  set_multiple_values?(values: Record<string, unknown>): void;
  /** @deprecated Use `cancelOperation` instead. */
  cancel_operation?(statusCode?: number, response?: unknown): unknown;
  models?: Record<string, ApializeModel>;
  [key: string]: unknown;
}

declare global {
  namespace Express {
    interface Request {
      apialize?: ApializeRequestContext;
    }
  }
}

// ---------------------------------------------------------------------------
// Public builders
// ---------------------------------------------------------------------------

export function list<TModel extends ApializeModel = ApializeModel>(
  model: TModel | ApializeRecordsFunction,
  options?: ListOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function single<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: SingleOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function create<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: CreateOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function update<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: UpdateOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function patch<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: PatchOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function destroy<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: DestroyOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function search<TModel extends ApializeModel = ApializeModel>(
  model: TModel | ApializeRecordsFunction,
  options?: SearchOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export function action<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options: ActionOptions<TModel>,
  modelOptions?: ModelOptions,
): ApializeRouter<TModel>;

export interface CrudOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  routes?: {
    list?: ListOptions<TModel>;
    search?: SearchOptions<TModel>;
    single?: SingleOptions<TModel>;
    create?: CreateOptions<TModel>;
    update?: UpdateOptions<TModel>;
    patch?: PatchOptions<TModel>;
    destroy?: DestroyOptions<TModel>;
  };
}

export function crud<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: CrudOptions<TModel>,
  modelOptions?: ModelOptions,
): Router;

export function apializeContext(req: Request, res: Response, next: NextFunction): void;

// ---------------------------------------------------------------------------
// createApialize — application-wide default options
// ---------------------------------------------------------------------------

/**
 * Per-operation option defaults usable inside a `createApialize` config.
 * Both the camelCase option names (e.g. `defaultPageSize`) and the
 * internal camelCase names (e.g. `defaultPageSize`) are accepted, plus an
 * optional `model_options` block applied to that operation.
 */
export type InstanceOperationConfig = Record<string, unknown> & {
  /** Runs before the model's and the call site's middleware; it is never replaced. */
  middleware?: RequestHandler[];
  modelOptions?: ModelOptions;
  /** @deprecated Use `modelOptions` instead. Snake_case names are still accepted. */
  model_options?: ModelOptions;
  error?: ApializeErrorHandler;
  formatError?: ApializeFormatError;
  serialize?: ApializeSerializer;
  serializeRecord?: ApializeRecordSerializer;
  /** @deprecated Use `serializeRecord` instead. Snake_case names are still accepted. */
  serialize_record?: ApializeRecordSerializer;
  authorize?: ApializeAuthorize;
};

/**
 * Configuration accepted by {@link createApialize}. A `default` block applies
 * to every operation; each per-operation block overrides it for that
 * operation only. Resolution precedence, lowest to highest:
 *
 *   built-in defaults < instance defaults < model apialize config < call-site options
 *
 * `middleware`, `pre` and `post` are the exception: they accumulate in that
 * order instead of being overridden.
 */
export interface CreateApializeConfig {
  /**
   * Top-level shortcut for `default.error` — applies to every operation. An
   * `error` set on a specific block takes precedence.
   */
  error?: ApializeErrorHandler;
  /**
   * Top-level shortcut for `default.formatError` — applies to every operation.
   * A `formatError` set on a specific block takes precedence.
   */
  formatError?: ApializeFormatError;
  default?: InstanceOperationConfig;
  list?: InstanceOperationConfig;
  search?: InstanceOperationConfig;
  single?: InstanceOperationConfig;
  create?: InstanceOperationConfig;
  update?: InstanceOperationConfig;
  patch?: InstanceOperationConfig;
  destroy?: InstanceOperationConfig;
  action?: InstanceOperationConfig;
}

/**
 * An apialize instance returned by {@link createApialize}. Mirrors the
 * top-level module, but every builder is pre-bound to the supplied defaults.
 */
export interface ApializeInstance {
  crud<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: CrudOptions<TModel>,
    modelOptions?: ModelOptions,
  ): Router;
  list<TModel extends ApializeModel = ApializeModel>(
    model: TModel | ApializeRecordsFunction,
    options?: ListOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  single<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: SingleOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  create<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: CreateOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  update<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: UpdateOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  patch<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: PatchOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  destroy<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: DestroyOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  search<TModel extends ApializeModel = ApializeModel>(
    model: TModel | ApializeRecordsFunction,
    options?: SearchOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  action<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options: ActionOptions<TModel>,
    modelOptions?: ModelOptions,
  ): ApializeRouter<TModel>;
  openapi: OpenAPIFunction;
  mount: OpenAPIFunction['mount'];
  apializeContext: typeof apializeContext;
  /** The resolved defaults supplied to `createApialize`. */
  defaults: CreateApializeConfig;
}

/**
 * Creates an apialize instance pre-bound to application-wide default options
 * so they can be shared across a codebase.
 *
 *   const apialize = createApialize({
 *     default: { idMapping: 'uuid' },
 *     search: { defaultPageSize: 25, maxPageSize: 200 },
 *   });
 *   app.use('/users', apialize.crud(User));
 */
export function createApialize(config?: CreateApializeConfig): ApializeInstance;

/**
 * @deprecated Use {@link createApialize}. The snake_case name is still exported
 * and reports itself once when called.
 */
export function create_apialize(config?: CreateApializeConfig): ApializeInstance;

// ---------------------------------------------------------------------------
// OpenAPI generation
// ---------------------------------------------------------------------------

export interface OpenAPIInfo {
  title?: string;
  version?: string;
  description?: string;
  termsOfService?: string;
  contact?: Record<string, unknown>;
  license?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface OpenAPIRoute {
  path: string;
  router: ApializeRouter;
}

export interface OpenAPIBuildOptions {
  info?: OpenAPIInfo;
  routes?: OpenAPIRoute[];
  servers?: Array<{ url: string; description?: string }>;
  security?: Array<Record<string, string[]>>;
  tags?: Array<{ name: string; description?: string }>;
  components?: Record<string, unknown>;
}

export interface OpenAPIDocument {
  openapi: string;
  info: OpenAPIInfo;
  paths: Record<string, Record<string, unknown>>;
  components: {
    schemas: Record<string, unknown>;
    [key: string]: unknown;
  };
  servers?: Array<{ url: string; description?: string }>;
  security?: Array<Record<string, string[]>>;
  tags?: Array<{ name: string; description?: string }>;
}

export interface OpenAPIFunction {
  (options?: OpenAPIBuildOptions): OpenAPIDocument;
  /**
   * Drop-in replacement for `app.use(path, ...handlers)` (or
   * `router.use(...)`) that records the mounted handlers in an internal
   * registry so `openapi.fromApp` can discover them automatically.
   *
   * Behaves identically to Express's `use` for routing purposes.
   */
  mount<T>(
    parent: T,
    path: string | string[] | RegExp,
    ...handlers: Array<Router | RequestHandler>
  ): T;
  mount<T>(parent: T, ...handlers: Array<Router | RequestHandler>): T;

  /**
   * Build a spec from every apialize router registered on `app` via
   * `openapi.mount`. Manually-provided `routes` (if any) are appended to
   * the discovered set.
   */
  fromApp(app: unknown, options?: OpenAPIBuildOptions): OpenAPIDocument;
}

export const openapi: OpenAPIFunction;

/**
 * Top-level re-export of `openapi.mount`. Use as a drop-in for
 * `app.use(path, router)` for any apialize router you want
 * `openapi.fromApp(app)` to discover.
 */
export const mount: OpenAPIFunction['mount'];
