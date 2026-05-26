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
  crud,
  openapi,
  mount,
  apializeContext,
  ApializeModel,
  ApializeContext,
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

const destroyOpts: DestroyOptions = {
  allow_force_destroy: true,
};

app.use('/items', list(Item, listOpts));
app.use('/items', single(Item, { id_mapping: 'external_id' }));
app.use('/items', create(Item, createOpts));
app.use('/items', update(Item));
app.use('/items', patch(Item));
app.use('/items', destroy(Item, destroyOpts));
app.use('/items', search(Item, searchOpts));

// Auto-discovery path: mount() records routes for openapi.fromApp().
mount(app, '/auto', list(Item));
mount(app, '/auto', single(Item));
openapi.mount(app, '/auto', create(Item));

app.use('/api/items', crud(Item));
app.use(apializeContext);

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
