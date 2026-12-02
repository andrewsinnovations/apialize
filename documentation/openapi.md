# OpenAPI Generation

Apialize can generate an OpenAPI 3.1 document from your mounted routers. Hand
the spec to Swagger UI, import it into Postman, feed it to an SDK generator,
or attach it to an OpenAI Custom GPT.

## Table of Contents

- [Quick Start](#quick-start)
- [How Discovery Works](#how-discovery-works)
- [Serving the Spec](#serving-the-spec)
- [Integration Targets](#integration-targets)
- [Customizing the Spec](#customizing-the-spec)
- [Authentication and Security Schemes](#authentication-and-security-schemes)
- [OpenAI Custom GPT Actions](#openai-custom-gpt-actions)
- [Filtering Routes for Sub-Specs](#filtering-routes-for-sub-specs)
- [Serving Swagger UI](#serving-swagger-ui)
- [What Apialize Maps Automatically](#what-apialize-maps-automatically)

## Quick Start

```javascript
const express = require('express');
const { mount, openapi, list, single, create } = require('apialize');
const { Item } = require('./models');

const app = express();
app.use(express.json());

// Use `mount` instead of `app.use` for any router you want in the spec.
mount(app, '/items', list(Item));
mount(app, '/items', single(Item));
mount(app, '/items', create(Item));

const spec = openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
});

app.get('/openapi.json', (req, res) => res.json(spec));
app.listen(3000);
```

That's it — `GET /openapi.json` now returns a complete OpenAPI 3.1 document.

## How Discovery Works

Apialize gives you two ways to assemble the spec:

1. **`openapi.fromApp(app)`** — walks an internal registry of routers
   recorded by `mount(...)` calls. Recommended for almost all cases.
2. **`openapi({ routes: [...] })`** — explicit, manual list of
   `{ path, router }` entries. Use when you can't or don't want to use
   `mount` (for example, building a spec for routers mounted on a different
   app).

### Why `mount` instead of `app.use`?

Express 5 hides mount paths inside closures — neither the regex nor the
original path string is exposed on the Layer object. There is no reliable way
to walk an Express 5 app and recover what was passed to `app.use('/items', …)`.

`mount(parent, path, router)` is a thin wrapper around `parent.use(path, router)`
that ALSO records the pair in a `WeakMap`. Routing behavior is byte-identical
to `app.use`; the only difference is that the mount is tracked.

```javascript
// These two lines behave the same way at request time:
app.use('/items', list(Item));
mount(app, '/items', list(Item));

// But only the mounted-via-`mount` form is discovered by:
openapi.fromApp(app);
```

`crud(model)` calls `mount` internally, so any router you create with `crud`
is discovered automatically when its parent is mounted via `mount`:

```javascript
mount(app, '/items', crud(Item)); // 7 operations, all discovered
```

Plain `express.Router()` instances also work — `mount` recurses into them
when discovery runs:

```javascript
const api = express.Router();
mount(api, '/items', list(Item));
mount(api, '/items', single(Item));
mount(app, '/api/v1', api);

openapi.fromApp(app);
// → /api/v1/items, /api/v1/items/{id}
```

## Serving the Spec

Serve the spec from the running app — it always reflects exactly what's
mounted, with no build step:

```javascript
const spec = openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
  servers: [{ url: 'https://api.example.com' }],
});

app.get('/openapi.json', (req, res) => res.json(spec));
```

The spec leaks your full schema and endpoint surface. Gate it in production:

```javascript
function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(404).end();
  next();
}

app.get('/openapi.json', requireAdmin, (req, res) => res.json(spec));
app.use('/docs', requireAdmin, swaggerUi.serve, swaggerUi.setup(spec));
```

## Integration Targets

| Tool                                         | What it consumes                            |
| -------------------------------------------- | ------------------------------------------- |
| **Swagger UI** (`swagger-ui-express`)        | spec object or URL                          |
| **Postman / Insomnia**                       | URL pointing at `/openapi.json`             |
| **`openapi-generator-cli`** (Java SDKs etc.) | URL pointing at `/openapi.json`             |
| **`openapi-typescript`** (TS types)          | URL pointing at `/openapi.json`             |
| **Stoplight / Redoc / Scalar** docs sites    | URL pointing at `/openapi.json`             |
| **OpenAI Custom GPT Actions**                | publicly reachable URL                      |
| **OpenAI function-calling / MCP**            | spec fetched at startup and bridged in code |

Every tool that accepts a URL can consume `/openapi.json` directly. Tools
that prefer a local file can `curl` it from your dev or staging server.

## Customizing the Spec

The full options bag accepted by `openapi()` and `openapi.fromApp()`:

```javascript
openapi.fromApp(app, {
  info: {
    title: 'My API',
    version: '1.2.3',
    description: 'Markdown supported here.',
    contact: { name: 'Platform Team', email: 'platform@example.com' },
    license: { name: 'MIT', url: 'https://opensource.org/licenses/MIT' },
  },
  servers: [
    { url: 'https://api.example.com', description: 'Production' },
    { url: 'https://staging.example.com', description: 'Staging' },
  ],
  security: [{ bearerAuth: [] }],
  tags: [
    { name: 'Item', description: 'Inventory items' },
    { name: 'User', description: 'User accounts' },
  ],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
  },
  // Optional: merge in extra routes that mount() didn't capture
  routes: [{ path: '/legacy', router: legacyRouter }],
});
```

## Authentication and Security Schemes

OpenAPI's `securitySchemes` describes how clients authenticate. Apialize
doesn't enforce auth on your routes — that's still your middleware's job —
but the generated spec needs to describe what you require so tools can
prompt for it.

```javascript
openapi.fromApp(app, {
  security: [{ bearerAuth: [] }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
      // or:
      apiKeyAuth: { type: 'apiKey', in: 'header', name: 'X-Api-Key' },
    },
  },
});
```

For OAuth flows, refer to the [OpenAPI 3.1 spec for
`oauth2`](https://spec.openapis.org/oas/v3.1.0#security-scheme-object).

## OpenAI Custom GPT Actions

Custom GPT Actions consume an OpenAPI spec at a **publicly reachable URL**.
The spec must include `servers` and (if your API needs auth)
`components.securitySchemes`.

```javascript
const spec = openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0.0' },
  servers: [{ url: 'https://api.example.com' }],
  security: [{ bearerAuth: [] }],
  components: {
    securitySchemes: {
      bearerAuth: { type: 'http', scheme: 'bearer' },
    },
  },
});

app.get('/openapi.json', (req, res) => res.json(spec));
```

In your Custom GPT, paste `https://api.example.com/openapi.json` into the
"Import from URL" field under Actions.

### Constraints to plan for

- **30-operation limit per GPT.** If your spec has more operations than that,
  generate a _subset_ spec per GPT — see
  [Filtering Routes for Sub-Specs](#filtering-routes-for-sub-specs).
- **No `localhost`.** OpenAI's servers must be able to reach the URL. Use a
  staging deploy or a tunnel (ngrok / cloudflared) for development.
- **HTTPS required.**
- **Operation IDs must be unique.** Apialize auto-generates them as
  `<operation><ResourceName>` (`listItem`, `createItem`, etc.). Actions get
  `action<Method><ResourceName><PathSegments>`: `POST /:id/pay-now` on `Order`
  is `actionPostOrderIdPayNow`, and an action at `/` ends in `Root`.

## Filtering Routes for Sub-Specs

`openapi.fromApp` returns a regular object — clip it before serving:

```javascript
const fullSpec = openapi.fromApp(app, {
  info: { title: 'My API', version: '1.0' },
});

// e.g. only expose /items/* to a GPT
function pickPaths(spec, prefix) {
  const filtered = {};
  for (const [pathKey, methods] of Object.entries(spec.paths)) {
    if (pathKey.startsWith(prefix)) filtered[pathKey] = methods;
  }
  return { ...spec, paths: filtered };
}

app.get('/openapi/items.json', (req, res) => res.json(pickPaths(fullSpec, '/items')));
```

If you want to build a sub-spec from a subset of routers instead, use the
explicit form:

```javascript
const itemsList = list(Item);
const itemsSingle = single(Item);
mount(app, '/items', itemsList);
mount(app, '/items', itemsSingle);

const gptSpec = openapi({
  info: { title: 'Items GPT', version: '1.0' },
  routes: [
    { path: '/items', router: itemsList },
    { path: '/items', router: itemsSingle },
  ],
});
```

## Serving Swagger UI

Most idiomatic option: `swagger-ui-express`.

```bash
npm install swagger-ui-express
```

```javascript
const swaggerUi = require('swagger-ui-express');
app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
```

Zero-dependency alternative — serve the JSON and a tiny HTML page that loads
Swagger UI from a CDN:

```javascript
app.get('/openapi.json', (req, res) => res.json(spec));

app.get('/docs', (req, res) => {
  res.type('html').send(`<!doctype html>
<html><head>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist/swagger-ui.css">
</head><body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist/swagger-ui-bundle.js"></script>
  <script>SwaggerUIBundle({ url: '/openapi.json', dom_id: '#swagger-ui' });</script>
</body></html>`);
});
```

Both work fine. Pick the dep-free version if you want to avoid pulling in
`swagger-ui-express`; pick the package if you want auth options, theme
customizations, or asset bundling handled for you.

## What Apialize Maps Automatically

When you call `openapi.fromApp(app)`, every discovered router contributes:

### Paths and HTTP methods

| Operation        | Path                                 | Method   |
| ---------------- | ------------------------------------ | -------- |
| `list(Model)`    | `/<mount>`                           | `GET`    |
| `single(Model)`  | `/<mount>/{id}`                      | `GET`    |
| `create(Model)`  | `/<mount>`                           | `POST`   |
| `update(Model)`  | `/<mount>/{id}`                      | `PUT`    |
| `patch(Model)`   | `/<mount>/{id}`                      | `PATCH`  |
| `destroy(Model)` | `/<mount>/{id}`                      | `DELETE` |
| `search(Model)`  | `/<mount>/search` (or `path` option) | `POST`   |

### Sequelize attribute → JSON Schema

| Sequelize type           | JSON Schema                           |
| ------------------------ | ------------------------------------- |
| `INTEGER`, `SMALLINT`, … | `type: 'integer', format: 'int32'`    |
| `BIGINT`                 | `type: 'integer', format: 'int64'`    |
| `FLOAT`, `REAL`          | `type: 'number', format: 'float'`     |
| `DOUBLE`                 | `type: 'number', format: 'double'`    |
| `DECIMAL`, `NUMERIC`     | `type: 'string', format: 'decimal'`   |
| `BOOLEAN`                | `type: 'boolean'`                     |
| `STRING(n)`, `CHAR(n)`   | `type: 'string', maxLength: n`        |
| `TEXT`                   | `type: 'string'`                      |
| `DATE`                   | `type: 'string', format: 'date-time'` |
| `DATEONLY`               | `type: 'string', format: 'date'`      |
| `UUID`, `UUIDV4`         | `type: 'string', format: 'uuid'`      |
| `ENUM(…)`                | `type: 'string', enum: […]`           |
| `JSON`, `JSONB`          | `type: 'object'`                      |
| `BLOB`                   | `type: 'string', format: 'binary'`    |

Nullability (`allowNull: true`) becomes `type: ['<base>', 'null']`.
`defaultValue` becomes `default`. `comment` becomes `description`.

### Per-operation behavior reflected in the spec

- `idMapping: 'external_id'` renames the property to `id` in the resource
  schema and uses `{id}` in the path.
- `aliases` rename properties in the resource schema.
- `allowedFields` / `blockedFields` filter create/update/patch inputs.
- `allowBulkCreate: true` makes the create body `oneOf: [object, array]`.
- Paranoid models advertise `?api:includeDeleted` on `list`, `single`, and
  `search` ONLY when `allowIncludeDeleted: true` is set on the operation
  (the default is `false`, so by default the parameter is not exposed and is
  ignored at runtime). Similarly, `?api:force` is advertised on `destroy`
  only when `allowForceDestroy: true` is set (also default `false`).
- Pagination, ordering, and `?api:countOnly` are advertised on `list`.
- Search request bodies document the full filter operator vocabulary.

### Components

- `<Model>` — the resource schema.
- `<Model>CreateInput` — the create-body schema (no auto-increment id, no
  managed timestamps, `NOT NULL`-without-default fields marked `required`).
- `<Model>UpdateInput` / `<Model>PatchInput` — body schemas for `update` /
  `patch`.
- `ApializeError` — shared error response shape.
