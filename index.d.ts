// Type definitions for apialize
// Project: https://github.com/andrewsinnovations/apialize

import type {
  Router,
  Request,
  Response,
  NextFunction,
  RequestHandler,
} from 'express';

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

export interface ApializeContext<TModel extends ApializeModel = ApializeModel> {
  req: Request;
  request: Request;
  res: Response;
  model: TModel;
  options: Record<string, unknown>;
  modelOptions: Record<string, unknown>;
  model_options: Record<string, unknown>;
  idMapping: string;
  id_mapping: string;
  /** The operation that produced this context (e.g. `'list'`, `'create'`). */
  operationType?: OperationType;
  transaction: unknown;
  preResult: unknown;
  payload: unknown;
  /** The loaded record on a resource `action` (undefined for collection actions). */
  record?: unknown;
  apialize?: ApializeRequestContext;
  /** Set when `cancel_operation` was called from a hook. */
  _cancelled?: boolean;
  /** Convenience helpers attached during request handling. */
  cancel_operation?(payload?: unknown, statusCode?: number): void;
  set_value?(name: string, value: unknown): void;
  set_values?(values: Record<string, unknown>): void;
  apply_where?(where: Record<string, unknown>): void;
  apply_include?(include: unknown): unknown;
  apply_options?(options: Record<string, unknown>): Record<string, unknown>;
  set_attribute?(name: string, value: unknown): void;
  [key: string]: unknown;
}

export type ApializeHook<TModel extends ApializeModel = ApializeModel> = (
  context: ApializeContext<TModel>
) => unknown | Promise<unknown>;

/**
 * A `list`/`search` records function, supplied in place of a model. Receives
 * the operation context — the same object an `action` handler gets, extended
 * with the resolved request intent — and returns the records the query would
 * have produced. Returning `{ rows, count }` reports an unpaged total for a
 * function that pages server-side.
 */
export type ApializeRecordsFunction = (
  context: ApializeRecordsContext
) =>
  | unknown[]
  | { rows: unknown[]; count?: number }
  | void
  | Promise<unknown[] | { rows: unknown[]; count?: number } | void>;

/** The context passed to a records function. */
export interface ApializeRecordsContext extends ApializeContext<ApializeModel> {
  /** No model backs this endpoint. */
  model: any;
  /** The requested filters, alias-resolved. */
  filtering: Record<string, unknown>;
  /** The requested ordering, defaults applied. */
  ordering: Array<{ order_by: string; direction: 'ASC' | 'DESC' }>;
  /** The resolved paging window. */
  paging: { page: number; size: number; limit?: number; offset?: number };
  /** True when only a count was requested (`api:count_only` / `count_only`). */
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
export type ApializeErrorHandler = (
  error: unknown,
  info: ApializeErrorInfo
) => void;

/**
 * Custom response serializer. Receives the request and the operation context
 * (with `context.payload` holding the default envelope) and returns the object
 * that becomes the response body. When omitted, the endpoint's default
 * envelope is returned unchanged.
 */
export type ApializeSerializer<TModel extends ApializeModel = ApializeModel> = (
  req: Request,
  context: ApializeContext<TModel>
) => unknown | Promise<unknown>;

/**
 * Per-record serializer. Applied to each row of `data` for list/search and to
 * the `record` for single, replacing each record with the returned object.
 * The envelope is left intact — use `serialize` to reshape the envelope.
 */
export type ApializeRecordSerializer<
  TModel extends ApializeModel = ApializeModel,
> = (
  record: any,
  context: ApializeContext<TModel>
) => unknown | Promise<unknown>;

/**
 * Authorization gate. Receives `(req, context)` and returns whether the call is
 * allowed. Runs before pre hooks and any query; a falsy return responds 403.
 */
export type ApializeAuthorize<TModel extends ApializeModel = ApializeModel> = (
  req: Request,
  context: ApializeContext<TModel>
) => boolean | Promise<boolean>;

// ---------------------------------------------------------------------------
// Per-operation options
// ---------------------------------------------------------------------------

export interface ApializeBaseOptions<
  TModel extends ApializeModel = ApializeModel,
> {
  /** Express middleware run before the operation handler. */
  middleware?: RequestHandler[];
  /**
   * Called when the operation throws. Defaults to a pino-backed logger that
   * writes the error to stderr.
   */
  error?: ApializeErrorHandler;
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
  serialize_record?: ApializeRecordSerializer<TModel>;
  /**
   * Authorization gate, `(req, context) => boolean`. Runs before pre hooks and
   * any query; a falsy return responds 403 Forbidden and stops the operation.
   */
  authorize?: ApializeAuthorize<TModel>;
  /** Pre-hook (or array of hooks) executed inside the transaction. */
  pre?: ApializeHookList<TModel>;
  /** Post-hook (or array of hooks) executed inside the transaction. */
  post?: ApializeHookList<TModel>;
  /** Maps an external API field name → internal database column. */
  field_aliases?: Record<string, string>;
  /** Synonym for `field_aliases`. */
  aliases?: Record<string, string>;
  /** Per-context overrides; pulled from `Model.options.apialize`. */
  apialize_context?: string;
  /** Automatically build relation_id_mapping from associations. */
  auto_relation_id_mapping?: boolean;
  /** Map relationships to a custom id field on the target model. */
  relation_id_mapping?:
    | Array<{ model: ApializeModel; id_field: string; pk_field?: string }>
    | Record<string, string>;
}

export interface ListOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  default_page_size?: number;
  max_page_size?: number;
  default_order_by?: string;
  default_order_dir?: 'ASC' | 'DESC';
  allow_filtering?: boolean;
  allow_ordering?: boolean;
  allow_filtering_on?: string[];
  block_filtering_on?: string[];
  allow_ordering_on?: string[];
  block_ordering_on?: string[];
  meta_show_filters?: boolean;
  meta_show_ordering?: boolean;
  disable_subquery?: boolean;
  flattening?: unknown;
  id_mapping?: string;
  /** When the underlying model is `paranoid`, honor `?api:include_deleted=1`. */
  allow_include_deleted?: boolean;
}

export interface SearchOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ListOptions<TModel> {
  /** Mount path under the router (default `/search`). */
  path?: string;
}

export interface SingleOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  id_mapping?: string;
  param_name?: string;
  related?: Array<RelatedConfig | ApializeModel>;
  member_routes?: MemberRouteConfig[];
  /**
   * First-class custom verbs mounted under `/:param/<path>` that share the CRUD
   * request lifecycle (authorize, scoped load, transaction, hooks,
   * serialization). Each entry inherits the single's `authorize`/`load`/
   * `id_mapping`/`param_name`/`error` unless it overrides them.
   */
  actions?: ActionEntry<TModel>[];
  /** Row-level scoping inherited by `actions` entries that omit their own. */
  load?: ActionLoad<TModel>;
  flattening?: unknown;
  /** When the underlying model is `paranoid`, honor `?api:include_deleted=1`. */
  allow_include_deleted?: boolean;
}

export interface CreateOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  validate?: boolean;
  allow_bulk_create?: boolean;
  allowed_fields?: string[];
  blocked_fields?: string[];
  id_mapping?: string;
}

export interface UpdateOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  validate?: boolean;
  allowed_fields?: string[];
  blocked_fields?: string[];
  id_mapping?: string;
}

export interface PatchOptions<
  TModel extends ApializeModel = ApializeModel,
> extends UpdateOptions<TModel> {}

export interface DestroyOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ApializeBaseOptions<TModel> {
  id_mapping?: string;
  /** When the underlying model is `paranoid`, honor `?api:force=1` for hard delete. */
  allow_force_destroy?: boolean;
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
  default?: Record<string, unknown> & { model_options?: ModelOptions };
  list?: ContextScopedOptions;
  search?: ContextScopedOptions;
  single?: ContextScopedOptions;
  create?: ContextScopedOptions;
  update?: ContextScopedOptions;
  patch?: ContextScopedOptions;
  destroy?: ContextScopedOptions;
  apialize_id?: string;
}

export interface ContextScopedOptions {
  default?: Record<string, unknown> & { model_options?: ModelOptions };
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
  through_attributes?: string[];
  id_mapping?: string;
  parent_id_mapping?: string;
  related?: RelatedConfig[];
  allow_create?: boolean;
  allow_update?: boolean;
  allow_patch?: boolean;
  allow_destroy?: boolean;
  allow_bulk_destroy?: boolean;
  allow_bulk_destroy_confirm?: boolean;
  [key: string]: unknown;
}

export interface MemberRouteConfig {
  path: string;
  method?:
    | 'get'
    | 'post'
    | 'put'
    | 'patch'
    | 'delete'
    | 'GET'
    | 'POST'
    | 'PUT'
    | 'PATCH'
    | 'DELETE';
  handler: (context: ApializeContext) => unknown | Promise<unknown>;
  middleware?: RequestHandler[];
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
  id_mapping?: string;
  /** URL param holding the record id (defaults to the path's param). */
  param_name?: string;
  /** Row-level scoping for the record load. */
  load?: ActionLoad<TModel>;
  /** Transition guard: allowed values of `status_field` before the handler. */
  from?: string[];
  /** Transition target written to `status_field` after the handler resolves. */
  to?: string;
  /** Column inspected by `from` and written by `to` (default `'status'`). */
  status_field?: string;
}

/** Options for the standalone {@link action} builder. */
export interface ActionOptions<
  TModel extends ApializeModel = ApializeModel,
> extends ActionOptionsBase<TModel> {}

/**
 * A single `actions` entry. Same as {@link ActionOptions} minus `model`;
 * `authorize`, `load`, `id_mapping`, `param_name` and `error` are inherited
 * from the parent single when omitted.
 */
export interface ActionEntry<
  TModel extends ApializeModel = ApializeModel,
> extends ActionOptionsBase<TModel> {}

// ---------------------------------------------------------------------------
// Routers returned by every operation builder
// ---------------------------------------------------------------------------

export type OperationType =
  | 'list'
  | 'single'
  | 'search'
  | 'create'
  | 'update'
  | 'patch'
  | 'destroy'
  | 'action';

export interface ApializeDescriptor<
  TModel extends ApializeModel = ApializeModel,
> {
  model: TModel;
  operationType: OperationType;
  config: Record<string, unknown>;
}

export type ApializeRouter<TModel extends ApializeModel = ApializeModel> =
  Router & {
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
  apply_where(where: Record<string, unknown>): void;
  apply_include(include: unknown): unknown;
  apply_options(options: Record<string, unknown>): Record<string, unknown>;
  set_value(name: string, value: unknown): void;
  set_values(values: Record<string, unknown>): void;
  get_value(name: string): unknown;
  get_values(): Record<string, unknown>;
  cancel_operation(payload?: unknown, statusCode?: number): void;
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
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function single<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: SingleOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function create<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: CreateOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function update<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: UpdateOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function patch<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: PatchOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function destroy<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options?: DestroyOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function search<TModel extends ApializeModel = ApializeModel>(
  model: TModel | ApializeRecordsFunction,
  options?: SearchOptions<TModel>,
  modelOptions?: ModelOptions
): ApializeRouter<TModel>;

export function action<TModel extends ApializeModel = ApializeModel>(
  model: TModel,
  options: ActionOptions<TModel>,
  modelOptions?: ModelOptions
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
  modelOptions?: ModelOptions
): Router;

export function apializeContext(
  req: Request,
  res: Response,
  next: NextFunction
): void;

// ---------------------------------------------------------------------------
// create_apialize — application-wide default options
// ---------------------------------------------------------------------------

/**
 * Per-operation option defaults usable inside a `create_apialize` config.
 * Both the snake_case option names (e.g. `default_page_size`) and the
 * internal camelCase names (e.g. `defaultPageSize`) are accepted, plus an
 * optional `model_options` block applied to that operation.
 */
export type InstanceOperationConfig = Record<string, unknown> & {
  model_options?: ModelOptions;
  error?: ApializeErrorHandler;
  serialize?: ApializeSerializer;
  serialize_record?: ApializeRecordSerializer;
  authorize?: ApializeAuthorize;
};

/**
 * Configuration accepted by {@link create_apialize}. A `default` block applies
 * to every operation; each per-operation block overrides it for that
 * operation only. Resolution precedence, lowest to highest:
 *
 *   built-in defaults < instance defaults < model apialize config < call-site options
 */
export interface CreateApializeConfig {
  /**
   * Top-level shortcut for `default.error` — applies to every operation. An
   * `error` set on a specific block takes precedence.
   */
  error?: ApializeErrorHandler;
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
 * An apialize instance returned by {@link create_apialize}. Mirrors the
 * top-level module, but every builder is pre-bound to the supplied defaults.
 */
export interface ApializeInstance {
  crud<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: CrudOptions<TModel>,
    modelOptions?: ModelOptions
  ): Router;
  list<TModel extends ApializeModel = ApializeModel>(
    model: TModel | ApializeRecordsFunction,
    options?: ListOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  single<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: SingleOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  create<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: CreateOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  update<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: UpdateOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  patch<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: PatchOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  destroy<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options?: DestroyOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  search<TModel extends ApializeModel = ApializeModel>(
    model: TModel | ApializeRecordsFunction,
    options?: SearchOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  action<TModel extends ApializeModel = ApializeModel>(
    model: TModel,
    options: ActionOptions<TModel>,
    modelOptions?: ModelOptions
  ): ApializeRouter<TModel>;
  openapi: OpenAPIFunction;
  mount: OpenAPIFunction['mount'];
  apializeContext: typeof apializeContext;
  /** The resolved defaults supplied to `create_apialize`. */
  defaults: CreateApializeConfig;
}

/**
 * Creates an apialize instance pre-bound to application-wide default options
 * so they can be shared across a codebase.
 *
 *   const apialize = create_apialize({
 *     default: { id_mapping: 'uuid' },
 *     search: { defaultPageSize: 25, maxPageSize: 200 },
 *   });
 *   app.use('/users', apialize.crud(User));
 */
export function create_apialize(
  config?: CreateApializeConfig
): ApializeInstance;

/**
 * Historical camelCase alias for {@link create_apialize}. Both names refer to
 * the same function; `create_apialize` is the documented form.
 */
export function createApialize(config?: CreateApializeConfig): ApializeInstance;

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
