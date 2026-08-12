// Type-only smoke test: must compile under `tsc --noEmit`.
// Exercises the public API surface from index.d.ts.

import express from 'express';
import {
  list,
  single,
  create,
  update,
  patch,
  destroy,
  search,
  action,
  crud,
  create_apialize,
  createApialize,
  openapi,
  mount,
  apializeContext,
  ApializeModel,
  ApializeContext,
  ApializeErrorHandler,
  ApializeSerializer,
  ApializeRecordSerializer,
  ApializeRecordsFunction,
  ApializeAuthorize,
  CreateApializeConfig,
  ListOptions,
  CreateOptions,
  SearchOptions,
  DestroyOptions,
  OpenAPIDocument,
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
  default_page_size: 25,
  max_page_size: 200,
  allow_filtering_on: ['name'],
  allow_ordering_on: ['name'],
  allow_include_deleted: true,
  meta_show_filters: true,
  pre: async (ctx: ApializeContext) => {
    ctx.apply_where?.({ tenant_id: 1 });
  },
};

const createOpts: CreateOptions = {
  validate: true,
  allow_bulk_create: false,
  allowed_fields: ['name'],
  blocked_fields: ['internal'],
};

const searchOpts: SearchOptions = { path: '/query' };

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
  allow_force_destroy: true,
};

app.use(
  '/items',
  list(Item, {
    ...listOpts,
    error: logError,
    serialize_record: serializeRecord,
  })
);
app.use(
  '/items',
  single(Item, { id_mapping: 'external_id', serialize: wrapEnvelope })
);
app.use('/items', create(Item, createOpts));
app.use('/items', update(Item));
app.use('/items', patch(Item));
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
  })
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
  })
);

// Auto-discovery path: mount() records routes for openapi.fromApp().
mount(app, '/auto', list(Item));
mount(app, '/auto', single(Item));
openapi.mount(app, '/auto', create(Item));

app.use('/api/items', crud(Item, { error: logError, serialize: wrapEnvelope }));
app.use(apializeContext);

// create_apialize: shared instance with application-wide defaults.
// The camelCase alias resolves to the same factory.
const legacyInstance = createApialize({ default: { id_mapping: 'uuid' } });
void legacyInstance.defaults;

const apializeConfig: CreateApializeConfig = {
  error: logError,
  default: { id_mapping: 'uuid', serialize: wrapEnvelope, authorize },
  search: { defaultPageSize: 25, maxPageSize: 200 },
  list: { serialize_record: serializeRecord },
  single: { serialize: (req, context) => context.payload, authorize },
};
const apialize = create_apialize(apializeConfig);
app.use('/shared', apialize.crud(Item));
app.use('/shared', apialize.list(Item, { error: logError }));
const sharedSpec: OpenAPIDocument = apialize.openapi.fromApp(app, {
  info: { title: 'Shared', version: '1.0.0' },
});
void sharedSpec.paths;

// Records function in place of a model for list/search.
const fetchItems: ApializeRecordsFunction = async (context) => {
  void context.filtering;
  void context.ordering.map((entry) => entry.order_by);
  void context.paging.page;
  if (context.count_only) {
    return { rows: [], count: 0 };
  }
  return [{ id: 1, name: 'Alpha' }];
};
app.use('/computed', list(fetchItems, { default_page_size: 25 }));
app.use('/computed', search(fetchItems, { path: '/query' }));
app.use(
  '/computed',
  apialize.list((context) => [{ id: context.req.path }])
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
