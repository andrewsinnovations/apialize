// Type-only smoke test: must compile under `tsc --noEmit`.
// Exercises the public API surface from index.d.ts.

import express from 'express';
import {
  action,
  ApializeAuthorize,
  apializeContext,
  ApializeContext,
  ApializeErrorHandler,
  ApializeModel,
  ApializeRecordSerializer,
  ApializeRecordsFunction,
  ApializeSerializer,
  create,
  create_apialize,
  createApialize,
  CreateApializeConfig,
  CreateOptions,
  crud,
  destroy,
  DestroyOptions,
  list,
  ListOptions,
  mount,
  openapi,
  OpenAPIDocument,
  patch,
  search,
  SearchOptions,
  single,
  update,
} from '..';

// Fake model that satisfies the ApializeModel shape.
const Item: ApializeModel = {
  name: 'Item',
  tableName: 'items',
  rawAttributes: { id: {}, name: {} },
  options: { paranoid: true, timestamps: true },
  async findOne() {
    return null;
  },
  async findAndCountAll() {
    return { rows: [], count: 0 };
  },
  async count() {
    return 0;
  },
  async create() {
    return {};
  },
  async update() {
    return [0];
  },
  async destroy() {
    return 0;
  },
};

const app = express();

const listOpts: ListOptions = {
  defaultPageSize: 25,
  maxPageSize: 200,
  maxFilterConditions: 100,
  maxInListSize: 500,
  allowFilteringOn: ['name'],
  allowOrderingOn: ['name'],
  allowIncludeDeleted: true,
  metaShowFilters: true,
  pre: async (ctx: ApializeContext) => {
    ctx.applyWhere?.({ tenant_id: 1 });
  },
};

const createOpts: CreateOptions = {
  validate: true,
  allowBulkCreate: false,
  maxBulkCreate: 250,
  allowedClientKeys: ['external_id'],
  allowedFields: ['name'],
  blockedFields: ['internal'],
};

const searchOpts: SearchOptions = { path: '/query', maxFilterDepth: 5 };

const logError: ApializeErrorHandler = (err, info) => {
  void err;
  void info.operation;
};

const wrapEnvelope: ApializeSerializer = (req, context) => ({
  method: req.method,
  operation: context.operationType,
  result: context.payload,
});

const serializeRecord: ApializeRecordSerializer = (record, context) => ({
  id: record.id,
  op: context.operationType,
});

const authorize: ApializeAuthorize = (req, context) =>
  req.headers['x-role'] === 'admin' && context.operationType !== undefined;

const destroyOpts: DestroyOptions = {
  allowForceDestroy: true,
  maxFilterConditions: 50,
  maxInListSize: 100,
};

app.use(
  '/items',
  list(Item, {
    ...listOpts,
    error: logError,
    serializeRecord: serializeRecord,
  }),
);
app.use('/items', single(Item, { idMapping: 'external_id', serialize: wrapEnvelope }));
app.use('/items', create(Item, createOpts));
app.use('/items', update(Item));
app.use('/items', patch(Item));
app.use(
  '/items',
  list(Item, {
    formatError: (error, req, context) => {
      const code: string = error.code;
      if (error.status === 500) return { code, at: req.path };
      if (error.code === 'VALIDATION_FAILED' && error.field && error.value !== undefined) {
        return `${error.field} cannot be ${JSON.stringify(error.value)}`;
      }
      if (context && error.field) return `${error.field}: ${error.message}`;
      if (error.code === 'FORBIDDEN') return Object.assign(new Error('Sign in'), { status: 401 });
      return undefined;
    },
  }),
);
const appWide = createApialize({ formatError: async error => error.reason ?? null });
void appWide;
app.use(
  '/items',
  create(Item, {
    relationNotFound: {
      owner_id: 'Invalid owner supplied.',
      category_id: (value, field, req) => `No ${field} '${String(value)}' (${req.method})`,
      group_id: async (value, _field, _req, context) =>
        `Unknown group ${String(value)} on ${context.operationType ?? 'write'}`,
    },
  }),
);
app.use('/items', destroy(Item, destroyOpts));
app.use('/items', search(Item, searchOpts));

// Standalone collection action (no record) and a single with inherited actions.
app.use(
  '/items',
  action(Item, {
    path: '/import',
    method: 'post',
    public: true,
    async handler(ctx: ApializeContext) {
      void ctx.transaction;
      return { imported: 0 };
    },
  }),
);
app.use(
  '/items',
  single(Item, {
    authorize,
    load: { where: (ctx: ApializeContext) => ({ tenant_id: 1 }) },
    actions: [
      {
        path: 'activate',
        method: 'post',
        from: ['pending'],
        to: 'active',
        load: { lock: true },
        async handler(ctx: ApializeContext) {
          void ctx.record;
          return { ok: true };
        },
      },
    ],
  }),
);

// Auto-discovery path: mount() records routes for openapi.fromApp().
mount(app, '/auto', list(Item));
mount(app, '/auto', single(Item));
openapi.mount(app, '/auto', create(Item));

app.use('/api/items', crud(Item, { error: logError, serialize: wrapEnvelope }));
app.use(apializeContext);

// createApialize: shared instance with application-wide defaults.
const instance = createApialize({ default: { idMapping: 'uuid' } });
void instance.defaults;

const apializeConfig: CreateApializeConfig = {
  error: logError,
  default: { idMapping: 'uuid', serialize: wrapEnvelope, authorize },
  search: { defaultPageSize: 25, maxPageSize: 200 },
  list: { serializeRecord: serializeRecord },
  single: { serialize: (req, context) => context.payload, authorize },
};
const apialize = createApialize(apializeConfig);

// The deprecated snake_case spellings and the deprecated factory name keep
// compiling, so upgrading the library does not break existing callers.
const deprecatedConfig: CreateApializeConfig = {
  default: { id_mapping: 'uuid' },
  list: { default_page_size: 10, serialize_record: serializeRecord },
};
void create_apialize(deprecatedConfig);

const deprecatedListOpts: ListOptions = {
  default_page_size: 10,
  allow_include_deleted: true,
  pre: async (ctx: ApializeContext) => {
    ctx.apply_where?.({ tenant_id: 1 });
  },
};
void deprecatedListOpts;
app.use('/shared', apialize.crud(Item));
app.use('/shared', apialize.list(Item, { error: logError }));
const sharedSpec: OpenAPIDocument = apialize.openapi.fromApp(app, {
  info: { title: 'Shared', version: '1.0.0' },
});
void sharedSpec.paths;

// Records function in place of a model for list/search.
const fetchItems: ApializeRecordsFunction = async context => {
  void context.filtering;
  void context.ordering.map(entry => entry.orderBy);
  void context.paging.page;
  if (context.countOnly) {
    return { rows: [], count: 0 };
  }
  return [{ id: 1, name: 'Alpha' }];
};
app.use('/computed', list(fetchItems, { defaultPageSize: 25 }));
app.use('/computed', search(fetchItems, { path: '/query' }));
app.use(
  '/computed',
  apialize.list(context => [{ id: context.req.path }]),
);

const spec: OpenAPIDocument = openapi({
  info: { title: 'X', version: '1.0.0' },
  routes: [{ path: '/items', router: list(Item) }],
  servers: [{ url: 'https://api.example.com' }],
});

const autoSpec: OpenAPIDocument = openapi.fromApp(app, {
  info: { title: 'Auto', version: '1.0.0' },
});
void autoSpec.paths;

void spec.paths;
void spec.components.schemas;

// context.where is read-only: reading it compiles, assigning it does not
// (at runtime the assignment throws).
const readOnlyWhereHook = (ctx: ApializeContext) => {
  const where: Record<string | symbol, unknown> | undefined = ctx.where;
  void where;
  // @ts-expect-error context.where cannot be assigned
  ctx.where = { tenant_id: 1 };
};
void readOnlyWhereHook;

// applyWhere takes an optional mode.
const applyWhereModes = (ctx: ApializeContext) => {
  ctx.applyWhere?.({ tenant_id: 1 });
  ctx.applyWhere?.({ tenant_id: 1 }, { mode: 'and' });
  ctx.applyWhere?.({ status: 'active' }, { mode: 'fallback' });
  ctx.applyMultipleWhere?.([{ a: 1 }, { b: 2 }], { mode: 'fallback' });
  // @ts-expect-error there is no 'replace' mode
  ctx.applyWhere?.({ tenant_id: 1 }, { mode: 'replace' });
  // @ts-expect-error unknown mode
  ctx.applyWhere?.({ tenant_id: 1 }, { mode: 'force' });
  // @ts-expect-error applyWhereIfNotExists was removed
  ctx.applyWhereIfNotExists?.({ tenant_id: 1 });
};
void applyWhereModes;

// Query-parameter filter lists on single and destroy only.
app.use('/filtered', single(Item, { blockFilteringOn: ['secret'], allowFilteringOn: ['status'] }));
// @ts-expect-error update and patch take no query-parameter conditions.
app.use('/filtered', update(Item, { allowFilteringOn: ['status'] }));
// @ts-expect-error update and patch take no query-parameter conditions.
app.use('/filtered', patch(Item, { blockFilteringOn: ['secret'] }));
const filteredDestroy: DestroyOptions = { blockFilteringOn: ['organization_id'] };
app.use('/filtered', destroy(Item, filteredDestroy));

// relationIdMapping is an array of { model, idField } entries.
app.use('/mapped', list(Item, { relationIdMapping: [{ model: Item, idField: 'uuid' }] }));
// @ts-expect-error the object form was never read and now throws at setup.
app.use('/mapped', create(Item, { relationIdMapping: { category: 'external_id' } }));

// Instance-wide middleware and per-operation options in createApialize.
const securedConfig: CreateApializeConfig = {
  default: { middleware: [(req, res, next) => next()] },
  create: { allowedClientKeys: ['external_id'], maxBulkCreate: 100 },
};
void createApialize(securedConfig);
const badMiddleware: CreateApializeConfig = {
  // @ts-expect-error middleware is an array of Express handlers.
  default: { middleware: 'auth' },
};
void badMiddleware;

// Pre hook results: the last one, and every one in run order.
app.use(
  '/results',
  list(Item, {
    post: (ctx: ApializeContext) => {
      const last: unknown = ctx.lastPreResult;
      const all: unknown[] = ctx.allPreResults;
      void last;
      void all;
    },
  }),
);
