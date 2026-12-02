// OpenAPI 3.1 spec generation for apialize operation routers.
//
// Usage:
//   const itemsList = list(Item);
//   app.use('/items', itemsList);
//   ...
//
//   const spec = openapi({
//     info: { title: 'My API', version: '1.0.0' },
//     routes: [
//       { path: '/items', router: itemsList },
//       ...
//     ],
//   });
//
// The descriptor that each operation builder attaches to
// `router.apialize._descriptor` carries everything we need (model,
// operationType, config). This file walks those descriptors and emits a
// merged OpenAPI document.

const OPENAPI_VERSION = '3.1.0';

/**
 * Resolves a human-readable schema/tag name for a model, falling back to the
 * table name and finally `'Resource'`.
 * @param {Object} model - The Sequelize model
 * @returns {string} The model name
 */
function getModelName(model) {
  if (!model) {
    return 'Resource';
  }
  if (model.name) {
    return model.name;
  }
  if (model.tableName) {
    return model.tableName;
  }
  return 'Resource';
}

/**
 * Returns a model's `rawAttributes` map, tolerating models that expose it on
 * the prototype. Returns an empty object when unavailable.
 * @param {Object} model - The Sequelize model
 * @returns {Object} The raw attributes map
 */
function getRawAttributes(model) {
  if (!model) {
    return {};
  }
  if (model.rawAttributes) {
    return model.rawAttributes;
  }
  if (model.prototype && model.prototype.rawAttributes) {
    return model.prototype.rawAttributes;
  }
  return {};
}

/**
 * Derives the uppercased Sequelize type key for an attribute (e.g. `'INTEGER'`,
 * `'STRING'`), used to map it onto an OpenAPI schema.
 * @param {Object} attribute - A Sequelize raw attribute
 * @returns {string} The type key, or '' when undeterminable
 */
function getTypeKeyName(attribute) {
  if (!attribute || !attribute.type) {
    return '';
  }
  if (attribute.type.key) {
    return String(attribute.type.key).toUpperCase();
  }
  if (attribute.type.constructor && attribute.type.constructor.name) {
    return String(attribute.type.constructor.name).toUpperCase();
  }
  return '';
}

/**
 * Maps a single Sequelize attribute to an OpenAPI 3.1 schema fragment,
 * including type/format, enum values, `maxLength`, description, default, and a
 * nullable union when the column allows null.
 * @param {Object} attribute - A Sequelize raw attribute
 * @returns {Object} The OpenAPI schema fragment
 */
function sequelizeAttributeToSchema(attribute) {
  const typeKey = getTypeKeyName(attribute);
  const schema = {};

  switch (typeKey) {
    case 'INTEGER':
    case 'TINYINT':
    case 'SMALLINT':
    case 'MEDIUMINT':
      schema.type = 'integer';
      schema.format = 'int32';
      break;
    case 'BIGINT':
      schema.type = 'integer';
      schema.format = 'int64';
      break;
    case 'FLOAT':
    case 'REAL':
      schema.type = 'number';
      schema.format = 'float';
      break;
    case 'DOUBLE':
    case 'DOUBLE PRECISION':
      schema.type = 'number';
      schema.format = 'double';
      break;
    case 'DECIMAL':
    case 'NUMERIC':
      schema.type = 'string';
      schema.format = 'decimal';
      break;
    case 'BOOLEAN':
      schema.type = 'boolean';
      break;
    case 'DATE':
      schema.type = 'string';
      schema.format = 'date-time';
      break;
    case 'DATEONLY':
      schema.type = 'string';
      schema.format = 'date';
      break;
    case 'TIME':
      schema.type = 'string';
      schema.format = 'time';
      break;
    case 'UUID':
    case 'UUIDV1':
    case 'UUIDV4':
      schema.type = 'string';
      schema.format = 'uuid';
      break;
    case 'JSON':
    case 'JSONB':
      schema.type = 'object';
      schema.additionalProperties = true;
      break;
    case 'ENUM':
      schema.type = 'string';
      if (attribute.values && Array.isArray(attribute.values)) {
        schema.enum = attribute.values.slice();
      } else if (attribute.type && attribute.type.values && Array.isArray(attribute.type.values)) {
        schema.enum = attribute.type.values.slice();
      }
      break;
    case 'ARRAY':
      schema.type = 'array';
      schema.items = {};
      break;
    case 'BLOB':
      schema.type = 'string';
      schema.format = 'binary';
      break;
    case 'STRING':
    case 'CHAR':
    case 'VARCHAR':
    case 'CITEXT':
    case 'TEXT':
    default:
      schema.type = 'string';
      if (attribute.type && attribute.type._length && typeof attribute.type._length === 'number') {
        schema.maxLength = attribute.type._length;
      } else if (
        attribute.type &&
        attribute.type.options &&
        typeof attribute.type.options.length === 'number'
      ) {
        schema.maxLength = attribute.type.options.length;
      }
      break;
  }

  if (attribute && attribute.comment) {
    schema.description = attribute.comment;
  }

  if (
    attribute &&
    typeof attribute.defaultValue !== 'undefined' &&
    attribute.defaultValue !== null &&
    typeof attribute.defaultValue !== 'function' &&
    typeof attribute.defaultValue !== 'object'
  ) {
    schema.default = attribute.defaultValue;
  }

  if (attribute && attribute.allowNull === true) {
    if (schema.type) {
      schema.type = [schema.type, 'null'];
    }
  }

  return schema;
}

/**
 * Reports whether an attribute is auto-generated by the database (auto-increment
 * or a `NOW()`-style default), so it can be excluded from create-input schemas.
 * @param {Object} attribute - A Sequelize raw attribute
 * @returns {boolean} True when the value is auto-generated
 */
function attributeIsAutoGenerated(attribute) {
  if (!attribute) {
    return false;
  }
  if (attribute.autoIncrement === true) {
    return true;
  }
  if (attribute._autoGenerated === true) {
    return true;
  }
  if (
    attribute.defaultValue &&
    typeof attribute.defaultValue === 'object' &&
    attribute.defaultValue.constructor &&
    /now/i.test(attribute.defaultValue.constructor.name || '')
  ) {
    return true;
  }
  return false;
}

/**
 * Reports whether a field is a Sequelize-managed timestamp column
 * (`createdAt`/`updatedAt`/`deletedAt`, honoring custom names and `timestamps:
 * false`), so it can be excluded from input schemas.
 * @param {string} name - The attribute name
 * @param {Object} model - The Sequelize model
 * @returns {boolean} True when the field is a managed timestamp
 */
function isTimestampField(name, model) {
  if (!model || !model.options) {
    return false;
  }
  const opts = model.options;
  if (opts.timestamps === false) {
    return false;
  }
  if (name === 'createdAt' && opts.createdAt !== false) {
    return true;
  }
  if (name === 'updatedAt' && opts.updatedAt !== false) {
    return true;
  }
  if (name === 'deletedAt' && opts.paranoid === true) {
    return true;
  }
  if (opts.createdAt && opts.createdAt === name) {
    return true;
  }
  if (opts.updatedAt && opts.updatedAt === name) {
    return true;
  }
  if (opts.deletedAt && opts.deletedAt === name) {
    return true;
  }
  return false;
}

/**
 * Renames schema properties from internal column names to their external alias
 * names, mirroring the `aliases` applied at runtime.
 * @param {Object} properties - The schema properties keyed by internal name
 * @param {Object} aliases - External→internal alias map
 * @returns {Object} The properties keyed by external name
 */
function applyAliases(properties, aliases) {
  if (!aliases || typeof aliases !== 'object') {
    return properties;
  }
  const result = {};
  const internalToExternal = {};
  for (const externalName of Object.keys(aliases)) {
    internalToExternal[aliases[externalName]] = externalName;
  }
  for (const key of Object.keys(properties)) {
    const externalName = internalToExternal[key] || key;
    result[externalName] = properties[key];
  }
  return result;
}

/**
 * Filters property keys by the operation's `allowedFields` / `blockedFields`
 * lists (allow-list first, then block-list).
 * @param {string[]} propertyKeys - The candidate property keys
 * @param {string[]} [allowed] - Allow-list of keys
 * @param {string[]} [blocked] - Block-list of keys
 * @returns {string[]} The retained keys
 */
function applyAllowedBlockedFields(propertyKeys, allowed, blocked) {
  let keys = propertyKeys;
  if (Array.isArray(allowed) && allowed.length > 0) {
    keys = keys.filter(k => allowed.includes(k));
  }
  if (Array.isArray(blocked) && blocked.length > 0) {
    keys = keys.filter(k => !blocked.includes(k));
  }
  return keys;
}

/**
 * Builds the OpenAPI object schema for a model, applying id-mapping, optional
 * exclusion of auto-generated/timestamp columns, allow/block field filtering,
 * aliasing, and (for create input) a `required` list.
 * @param {Object} model - The Sequelize model
 * @param {Object} [options={}] - Build options (idMapping, forCreate,
 *   excludeAutoGenerated, excludeTimestamps, allowedFields, blockedFields,
 *   aliases)
 * @returns {Object} The OpenAPI schema object
 */
function buildResourceSchema(model, options = {}) {
  const attrs = getRawAttributes(model);
  const properties = {};
  const required = [];

  const idMapping = options.idMapping || 'id';
  const excludeAuto = options.excludeAutoGenerated === true;
  const excludeTimestamps = options.excludeTimestamps === true;
  const forCreate = options.forCreate === true;

  const allKeys = Object.keys(attrs);
  for (const name of allKeys) {
    const attr = attrs[name];

    if (excludeTimestamps && isTimestampField(name, model)) {
      continue;
    }

    if (excludeAuto && attributeIsAutoGenerated(attr)) {
      continue;
    }

    const schema = sequelizeAttributeToSchema(attr);
    const outName = name === idMapping ? 'id' : name;
    properties[outName] = schema;

    if (
      forCreate &&
      attr.allowNull === false &&
      typeof attr.defaultValue === 'undefined' &&
      !attributeIsAutoGenerated(attr) &&
      name !== idMapping
    ) {
      required.push(outName);
    }
  }

  let keys = Object.keys(properties);
  keys = applyAllowedBlockedFields(keys, options.allowedFields, options.blockedFields);
  const filtered = {};
  for (const k of keys) {
    filtered[k] = properties[k];
  }

  const aliased = applyAliases(filtered, options.aliases);

  const schema = {
    type: 'object',
    properties: aliased,
  };

  const filteredRequired = required.filter(r => keys.includes(r));
  if (filteredRequired.length > 0) {
    schema.required = filteredRequired;
  }

  return schema;
}

/**
 * Builds a JSON Schema `$ref` pointing at a named component schema.
 * @param {string} name - The component schema name
 * @returns {Object} A `{ $ref }` object
 */
function refTo(name) {
  return { $ref: `#/components/schemas/${name}` };
}

/**
 * The schema for the standard apialize error envelope.
 * @returns {Object} The `ApializeError` schema
 */
function errorResponseSchema() {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      error: { type: 'string' },
      operation: { type: 'string' },
    },
    required: ['success', 'error'],
  };
}

/**
 * The error responses (400/404/500) shared by every operation.
 * @returns {Object} A responses map keyed by status code
 */
function commonErrorResponses() {
  return {
    400: {
      description: 'Bad Request',
      content: {
        'application/json': { schema: refTo('ApializeError') },
      },
    },
    404: {
      description: 'Not Found',
      content: {
        'application/json': { schema: refTo('ApializeError') },
      },
    },
    500: {
      description: 'Internal Server Error',
      content: {
        'application/json': { schema: refTo('ApializeError') },
      },
    },
  };
}

/**
 * The shared `api:*` query parameters for paging, ordering, and count-only
 * requests on list endpoints.
 * @returns {Object[]} The OpenAPI parameter objects
 */
function paginationParameters() {
  return [
    {
      name: 'api:page',
      in: 'query',
      schema: { type: 'integer', minimum: 1, default: 1 },
      description: 'Page number (1-based).',
    },
    {
      name: 'api:pageSize',
      in: 'query',
      schema: { type: 'integer', minimum: 1 },
      description: 'Records per page.',
    },
    {
      name: 'api:orderBy',
      in: 'query',
      schema: { type: 'string' },
      description: 'Comma-separated field list. Prefix with `-` for DESC or `+` for ASC.',
    },
    {
      name: 'api:orderDir',
      in: 'query',
      schema: { type: 'string', enum: ['ASC', 'DESC'] },
      description: 'Default sort direction when not specified per-field.',
    },
    {
      name: 'api:countOnly',
      in: 'query',
      schema: { type: 'boolean' },
      description: 'Return only the matching row count.',
    },
  ];
}

/**
 * The `api:includeDeleted` query parameter — emitted only for paranoid models
 * whose operation opts in via `allowIncludeDeleted`.
 * @param {Object} model - The Sequelize model
 * @param {Object} config - The operation config
 * @returns {Object[]} The parameter object in an array, or an empty array
 */
function paranoidParameter(model, config) {
  if (!model || !model.options || model.options.paranoid !== true) {
    return [];
  }
  if (!config || config.allowIncludeDeleted !== true) {
    return [];
  }
  return [
    {
      name: 'api:includeDeleted',
      in: 'query',
      schema: { type: 'boolean' },
      description: 'When true, include soft-deleted rows in the response (paranoid models only).',
    },
  ];
}

/**
 * The response envelope schema for list/search: `success`, a `data` array of
 * records, and paging `meta`.
 * @param {string} resourceName - The record component schema name
 * @returns {Object} The response schema
 */
function paginatedListResponseSchema(resourceName) {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      data: {
        type: 'array',
        items: refTo(resourceName),
      },
      meta: {
        type: 'object',
        properties: {
          paging: {
            type: 'object',
            properties: {
              page: { type: 'integer' },
              size: { type: 'integer' },
              totalPages: { type: 'integer' },
              count: { type: 'integer' },
            },
          },
        },
      },
    },
    required: ['success'],
  };
}

/**
 * The response envelope schema for a single record: `success` and `record`.
 * @param {string} resourceName - The record component schema name
 * @returns {Object} The response schema
 */
function singleRecordResponseSchema(resourceName) {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      record: refTo(resourceName),
    },
    required: ['success', 'record'],
  };
}

/**
 * The response envelope schema for create: `success` plus the new `id` (or
 * `ids` for a bulk create).
 * @returns {Object} The response schema
 */
function createResponseSchema() {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      id: {},
      ids: { type: 'array', items: {} },
    },
    required: ['success'],
  };
}

/**
 * The response envelope schema for destroy/patch: `success` and the affected
 * `id`.
 * @returns {Object} The response schema
 */
function destroyResponseSchema() {
  return {
    type: 'object',
    properties: {
      success: { type: 'boolean' },
      id: {},
    },
    required: ['success'],
  };
}

/**
 * A minimal `{ success: boolean }` response envelope schema.
 * @returns {Object} The response schema
 */
function genericSuccessResponseSchema() {
  return {
    type: 'object',
    properties: { success: { type: 'boolean' } },
    required: ['success'],
  };
}

/**
 * The request-body schema for the search endpoint: `filtering`, `ordering`,
 * `paging`, `includeDeleted`, and `countOnly`.
 * @param {string} resourceName - The model name (used in the description)
 * @returns {Object} The request schema
 */
function searchRequestSchema(resourceName) {
  return {
    type: 'object',
    properties: {
      filtering: {
        type: 'object',
        additionalProperties: true,
        description:
          'Field-level filters. Supports `eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `notIn`, `contains`, `icontains`, `notContains`, `notIcontains`, `startsWith`, `endsWith`, `notStartsWith`, `notEndsWith`, `isTrue`, `isFalse`, `isNull`, `notNull`, `isEmpty`, `notEmpty`.',
      },
      ordering: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            orderBy: { type: 'string' },
            direction: { type: 'string', enum: ['ASC', 'DESC'] },
          },
        },
      },
      paging: {
        type: 'object',
        properties: {
          page: { type: 'integer', minimum: 1 },
          size: { type: 'integer', minimum: 1 },
        },
      },
      includeDeleted: {
        type: 'boolean',
        description: 'Paranoid models only. When true, soft-deleted rows are included.',
      },
      countOnly: { type: 'boolean' },
    },
    description: `Search request body for ${resourceName}.`,
  };
}

/**
 * The `id` path parameter, noting the underlying column when `idMapping`
 * differs from `id`.
 * @param {string} idMapping - The configured id mapping
 * @returns {Object} The OpenAPI path parameter object
 */
function idParameter(idMapping) {
  return {
    name: 'id',
    in: 'path',
    required: true,
    schema: { type: 'string' },
    description: `Resource identifier${
      idMapping && idMapping !== 'id' ? ` (mapped to \`${idMapping}\`)` : ''
    }.`,
  };
}

/**
 * Builds the OpenAPI operation object for one router descriptor, dispatching on
 * `operationType` and registering any component schemas it needs along the way.
 * @param {Object} descriptor - The router descriptor (model, operationType, config)
 * @param {Object} schemas - The shared component schemas map (mutated)
 * @returns {Object|null} The operation object, or null for unknown types
 */
function descriptorToOperation(descriptor, schemas) {
  const { model, operationType, config = {} } = descriptor;
  const resourceName = getModelName(model);
  const idMapping = config.idMapping || 'id';
  const tags = [resourceName];
  const errors = commonErrorResponses();

  switch (operationType) {
    case 'list': {
      ensureSchema(schemas, resourceName, () =>
        buildResourceSchema(model, {
          idMapping,
          excludeAuto: false,
          aliases: config.aliases,
        }),
      );
      return {
        operationId: `list${resourceName}`,
        tags,
        summary: `List ${resourceName} records`,
        parameters: [...paginationParameters(), ...paranoidParameter(model, config)],
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: paginatedListResponseSchema(resourceName),
              },
            },
          },
          ...errors,
        },
      };
    }
    case 'search': {
      ensureSchema(schemas, resourceName, () =>
        buildResourceSchema(model, { idMapping, aliases: config.aliases }),
      );
      return {
        operationId: `search${resourceName}`,
        tags,
        summary: `Advanced search over ${resourceName}`,
        requestBody: {
          content: {
            'application/json': { schema: searchRequestSchema(resourceName) },
          },
        },
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: paginatedListResponseSchema(resourceName),
              },
            },
          },
          ...errors,
        },
      };
    }
    case 'single': {
      ensureSchema(schemas, resourceName, () =>
        buildResourceSchema(model, { idMapping, aliases: config.aliases }),
      );
      return {
        operationId: `get${resourceName}`,
        tags,
        summary: `Get a single ${resourceName} by id`,
        parameters: [idParameter(idMapping), ...paranoidParameter(model, config)],
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: singleRecordResponseSchema(resourceName),
              },
            },
          },
          ...errors,
        },
      };
    }
    case 'create': {
      const inputName = `${resourceName}CreateInput`;
      ensureSchema(schemas, resourceName, () =>
        buildResourceSchema(model, { idMapping, aliases: config.aliases }),
      );
      ensureSchema(schemas, inputName, () =>
        buildResourceSchema(model, {
          idMapping,
          forCreate: true,
          excludeAutoGenerated: true,
          excludeTimestamps: true,
          allowedFields: config.allowedFields,
          blockedFields: config.blockedFields,
          aliases: config.aliases,
        }),
      );

      let requestSchema = refTo(inputName);
      if (config.allowBulkCreate === true) {
        requestSchema = {
          oneOf: [refTo(inputName), { type: 'array', items: refTo(inputName) }],
        };
      }

      return {
        operationId: `create${resourceName}`,
        tags,
        summary: `Create a ${resourceName}`,
        requestBody: {
          required: true,
          content: { 'application/json': { schema: requestSchema } },
        },
        responses: {
          201: {
            description: 'Created',
            content: {
              'application/json': { schema: createResponseSchema() },
            },
          },
          ...errors,
        },
      };
    }
    case 'update':
    case 'patch': {
      const inputName = `${resourceName}${operationType === 'patch' ? 'Patch' : 'Update'}Input`;
      ensureSchema(schemas, inputName, () =>
        buildResourceSchema(model, {
          idMapping,
          forCreate: false,
          excludeAutoGenerated: true,
          excludeTimestamps: true,
          allowedFields: config.allowedFields,
          blockedFields: config.blockedFields,
          aliases: config.aliases,
        }),
      );

      const isPatch = operationType === 'patch';
      return {
        operationId: `${isPatch ? 'patch' : 'update'}${resourceName}`,
        tags,
        summary: `${isPatch ? 'Partially update' : 'Replace'} a ${resourceName}`,
        parameters: [idParameter(idMapping)],
        requestBody: {
          required: true,
          content: {
            'application/json': { schema: refTo(inputName) },
          },
        },
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': {
                schema: isPatch ? destroyResponseSchema() : genericSuccessResponseSchema(),
              },
            },
          },
          ...errors,
        },
      };
    }
    case 'destroy': {
      const params = [idParameter(idMapping)];
      const isParanoid = model && model.options && model.options.paranoid === true;
      if (isParanoid && config && config.allowForceDestroy === true) {
        params.push({
          name: 'api:force',
          in: 'query',
          schema: { type: 'boolean' },
          description: 'When true, perform a hard delete instead of a soft delete.',
        });
      }
      return {
        operationId: `delete${resourceName}`,
        tags,
        summary: `Delete a ${resourceName}`,
        parameters: params,
        responses: {
          200: {
            description: 'OK',
            content: {
              'application/json': { schema: destroyResponseSchema() },
            },
          },
          ...errors,
        },
      };
    }
    case 'action': {
      return actionOperation(descriptor, resourceName, tags, errors);
    }
    default:
      return null;
  }
}

/**
 * Extracts every Express route parameter name from a path
 * (e.g. `/:id/items/:item_id` → `['id', 'item_id']`).
 * @param {string} path - The route path
 * @returns {string[]} The parameter names in order
 */
function pathParamNames(path) {
  const matches = (path || '').match(/:([A-Za-z0-9_]+)/g) || [];
  return matches.map(token => token.slice(1));
}

/**
 * Upper-cases the first character of a string.
 * @param {string} value - The string
 * @returns {string} The string with its first character upper-cased
 */
function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/**
 * Builds a camelCase operationId for an action, matching the other generated
 * ids (`listItem`, `createItem`): `action` + method + resource + each path
 * segment, e.g. `POST /:id/pay-now` on `Order` → `actionPostOrderIdPayNow`.
 * The root path `/` contributes `Root`.
 * @param {string} method - The lower-case HTTP method
 * @param {string} resourceName - The model's schema/tag name
 * @param {string} subPath - The action's sub-path
 * @returns {string} The operationId
 */
function actionOperationId(method, resourceName, subPath) {
  const words = String(subPath)
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  const slug = words.length > 0 ? words.map(capitalize).join('') : 'Root';
  return `action${capitalize(method)}${resourceName}${slug}`;
}

/**
 * Builds the OpenAPI operation object for an `action` descriptor: path params,
 * a request-body passthrough for write methods, and the standard error
 * responses plus 403 (always gated) and 409 (when a `from` guard is set).
 * @param {Object} descriptor - The action router descriptor
 * @param {string} resourceName - The model's schema/tag name
 * @param {string[]} tags - The OpenAPI tags for the operation
 * @param {Object} errors - The shared error responses to spread in
 * @returns {Object} The OpenAPI operation object
 */
function actionOperation(descriptor, resourceName, tags, errors) {
  const config = descriptor.config || {};
  const method = (config.method || 'post').toLowerCase();
  const subPath = config.path || '/';

  const paramNames = pathParamNames(subPath);

  const operation = {
    operationId: actionOperationId(method, resourceName, subPath),
    tags,
    summary: `${method.toUpperCase()} ${subPath} action on ${resourceName}`,
    responses: {
      200: {
        description: 'OK',
        content: {
          'application/json': { schema: genericSuccessResponseSchema() },
        },
      },
      403: {
        description: 'Forbidden',
        content: { 'application/json': { schema: refTo('ApializeError') } },
      },
      ...errors,
    },
  };

  if (paramNames.length > 0) {
    operation.parameters = paramNames.map(name => ({
      name,
      in: 'path',
      required: true,
      schema: { type: 'string' },
      description: `Path parameter \`${name}\`.`,
    }));
  }

  const carriesBody = method !== 'get' && method !== 'delete';
  if (carriesBody) {
    operation.requestBody = {
      content: {
        'application/json': {
          schema: { type: 'object', additionalProperties: true },
        },
      },
    };
  }

  if (Array.isArray(config.from)) {
    operation.responses[409] = {
      description: 'Conflict',
      content: { 'application/json': { schema: refTo('ApializeError') } },
    };
  }

  return operation;
}

/**
 * Lazily registers a component schema under `name`, building it via `factory`
 * only when it is not already present.
 * @param {Object} schemas - The component schemas map (mutated)
 * @param {string} name - The schema name
 * @param {Function} factory - Produces the schema on first use
 */
function ensureSchema(schemas, name, factory) {
  if (!schemas[name]) {
    schemas[name] = factory();
  }
}

const HTTP_METHOD_BY_OP = {
  list: 'get',
  single: 'get',
  search: 'post',
  create: 'post',
  update: 'put',
  patch: 'patch',
  destroy: 'delete',
};

/**
 * Computes the OpenAPI path for an operation from its mount base, operation
 * type, and config — appending `/{id}`, the search sub-path, or an action's
 * sub-path (with `:param` rewritten to `{param}`) as appropriate.
 * @param {string} basePath - The router's mount path
 * @param {string} operationType - The operation type
 * @param {Object} config - The descriptor config
 * @returns {string} The OpenAPI path
 */
function endpointPathFor(basePath, operationType, config) {
  const trimmedBase = basePath && basePath !== '/' ? basePath.replace(/\/+$/, '') : '';
  switch (operationType) {
    case 'list':
    case 'create':
      return trimmedBase || '/';
    case 'search': {
      const searchPath = (config && config.path) || '/search';
      const normalized = searchPath.startsWith('/') ? searchPath : `/${searchPath}`;
      return `${trimmedBase}${normalized}`;
    }
    case 'single':
    case 'update':
    case 'patch':
    case 'destroy':
      return `${trimmedBase}/{id}`;
    case 'action': {
      const sub = (config && config.path) || '/';
      const normalized = sub.startsWith('/') ? sub : `/${sub}`;
      const oasPath = normalized.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
      return `${trimmedBase}${oasPath}`;
    }
    default:
      return trimmedBase || '/';
  }
}

/**
 * Reads the apialize descriptor an operation builder attached to its router.
 * @param {Object} router - A router returned by an operation builder
 * @returns {Object|null} The descriptor, or null when absent
 */
function getDescriptorFromRouter(router) {
  if (!router || !router.apialize) {
    return null;
  }
  if (router.apialize._descriptor) {
    return router.apialize._descriptor;
  }
  return null;
}

/**
 * Builds the OpenAPI `paths` object from `{ path, router }` entries, resolving
 * each router's descriptor to a method + path + operation. Unrecognized entries
 * are skipped.
 * @param {Array<{path: string, router: Object}>} routes - The mounted routes
 * @param {Object} schemas - The component schemas map (mutated)
 * @returns {Object} The OpenAPI paths object
 */
function buildPaths(routes, schemas) {
  const paths = {};

  for (const entry of routes) {
    if (!entry || !entry.router || !entry.path) {
      continue;
    }
    const descriptor = getDescriptorFromRouter(entry.router);
    if (!descriptor) {
      continue;
    }

    const method =
      descriptor.operationType === 'action'
        ? (descriptor.config && descriptor.config.method) || 'post'
        : HTTP_METHOD_BY_OP[descriptor.operationType];
    if (!method) {
      continue;
    }

    const operation = descriptorToOperation(descriptor, schemas);
    if (!operation) {
      continue;
    }

    const fullPath = endpointPathFor(entry.path, descriptor.operationType, descriptor.config);

    if (!paths[fullPath]) {
      paths[fullPath] = {};
    }
    paths[fullPath][method] = operation;
  }

  return paths;
}

/**
 * Builds a complete OpenAPI 3.1 document from a list of apialize routes.
 * @param {Object} [options={}] - Document options: `info`, `routes`, `servers`,
 *   `security`, `tags`, and extra `components` to merge in
 * @returns {Object} The OpenAPI document
 */
function openapi(options = {}) {
  const info = Object.assign({ title: 'Apialize API', version: '1.0.0' }, options.info || {});

  const schemas = {};
  schemas.ApializeError = errorResponseSchema();

  const paths = buildPaths(options.routes || [], schemas);

  const document = {
    openapi: OPENAPI_VERSION,
    info,
    paths,
    components: { schemas },
  };

  if (options.servers) {
    document.servers = options.servers;
  }
  if (options.security) {
    document.security = options.security;
  }
  if (options.tags) {
    document.tags = options.tags;
  }

  if (options.components && typeof options.components === 'object') {
    document.components = mergeComponents(document.components, options.components);
  }

  return document;
}

/**
 * Shallow-merges a user-supplied `components` object into the generated one,
 * combining nested objects (e.g. `schemas`) one level deep.
 * @param {Object} base - The generated components
 * @param {Object} extra - The user-supplied components
 * @returns {Object} The merged components
 */
function mergeComponents(base, extra) {
  const result = Object.assign({}, base);
  for (const key of Object.keys(extra)) {
    if (result[key] && typeof result[key] === 'object' && typeof extra[key] === 'object') {
      result[key] = Object.assign({}, result[key], extra[key]);
    } else {
      result[key] = extra[key];
    }
  }
  return result;
}

// ---------------------------------------------------------------------------
// Auto-discovery: mount() + fromApp()
// ---------------------------------------------------------------------------
//
// Express 5 hides Layer mount paths inside closures (the path string is not
// retained on the Layer, and the path-to-regexp v8 matcher keeps both `regexp`
// and `keys` private). Reverse-engineering is not reliable across versions.
//
// Instead of fragile introspection, we offer a tiny `mount()` helper that is a
// drop-in for `app.use(path, handler)`. It calls Express's `use()` exactly the
// same way and additionally records `{ path, router }` in a WeakMap keyed by
// the parent app/router. `fromApp(app)` then walks that registry — including
// nested plain Routers — to build the spec with zero duplication.

const MOUNT_REGISTRY = new WeakMap();

/**
 * Records a mounted apialize router (or plain Router) under `parent` in the
 * discovery registry, so `fromApp()` can later surface it. Non-router handlers
 * are ignored.
 * @param {Object} parent - The parent app/router the handler was mounted on
 * @param {string} path - The mount path
 * @param {Object} handler - The mounted handler
 */
function recordMount(parent, path, handler) {
  if (!parent || !handler) {
    return;
  }
  const isApializeRouter = !!(handler.apialize && handler.apialize._descriptor);
  const looksLikeRouter =
    typeof handler === 'function' &&
    (Array.isArray(handler.stack) || typeof handler.use === 'function');

  if (!isApializeRouter && !looksLikeRouter) {
    return;
  }

  let entries = MOUNT_REGISTRY.get(parent);
  if (!entries) {
    entries = [];
    MOUNT_REGISTRY.set(parent, entries);
  }
  entries.push({ path: normalizeMountPath(path), router: handler });
}

/**
 * Normalizes a mount path argument to a single string path, defaulting to '/'.
 * @param {string|string[]} path - The mount path (string or array form)
 * @returns {string} The normalized path
 */
function normalizeMountPath(path) {
  if (typeof path === 'string') {
    return path || '/';
  }
  if (Array.isArray(path) && typeof path[0] === 'string') {
    return path[0];
  }
  return '/';
}

/**
 * Joins a base path and a segment into a single normalized path, collapsing
 * redundant slashes and treating '/' as empty.
 * @param {string} base - The base path
 * @param {string} segment - The segment to append
 * @returns {string} The joined path
 */
function joinPaths(base, segment) {
  const a = base || '';
  const b = segment || '';
  if (!a || a === '/') {
    return b || '/';
  }
  if (!b || b === '/') {
    return a;
  }
  const left = a.endsWith('/') ? a.slice(0, -1) : a;
  const right = b.startsWith('/') ? b : `/${b}`;
  return left + right;
}

/**
 * Drop-in for `app.use(path, ...handlers)` that also records the mounted
 * routers for later auto-discovery by `openapi.fromApp(app)`. The signature
 * also accepts `mount(parent, ...handlers)` (no path) for root mounts. Express's
 * real `use()` is always called so behavior is identical.
 * @param {Object} parent - The Express app or Router to mount onto
 * @param {string|Function} pathOrHandler - A mount path, or the first handler
 * @param {...Function} rest - The remaining handlers
 * @returns {Object} The parent (for chaining)
 */
function mount(parent, pathOrHandler, ...rest) {
  if (!parent || typeof parent.use !== 'function') {
    throw new TypeError('openapi.mount: first argument must be an Express app or Router');
  }

  let path = '/';
  let handlers;
  const looksLikePath =
    typeof pathOrHandler === 'string' ||
    Array.isArray(pathOrHandler) ||
    pathOrHandler instanceof RegExp;

  if (looksLikePath) {
    path = pathOrHandler;
    handlers = rest;
  } else {
    handlers = [pathOrHandler, ...rest];
  }

  if (looksLikePath) {
    parent.use(path, ...handlers);
  } else {
    parent.use(...handlers);
  }

  for (const handler of handlers.flat()) {
    recordMount(parent, path, handler);
  }

  return parent;
}

/**
 * Recursively walks the mount registry from `parent`, collecting every
 * discovered apialize router as a `{ path, router }` entry. Nested plain Routers
 * are traversed too; `seen` guards against cycles and duplicates.
 * @param {Object} parent - The app/router to walk from
 * @param {string} basePath - The accumulated mount path
 * @param {Set} seen - Routers already collected
 * @returns {Array<{path: string, router: Object}>} The discovered routes
 */
function collectFromRegistry(parent, basePath, seen) {
  const entries = MOUNT_REGISTRY.get(parent);
  if (!entries || entries.length === 0) {
    return [];
  }

  const collected = [];

  for (const entry of entries) {
    if (!entry || !entry.router) {
      continue;
    }
    if (seen.has(entry.router)) {
      continue;
    }
    seen.add(entry.router);

    const fullPath = joinPaths(basePath, entry.path);

    if (entry.router.apialize && entry.router.apialize._descriptor) {
      collected.push({ path: fullPath, router: entry.router });
    }

    const nested = collectFromRegistry(entry.router, fullPath, seen);
    for (const item of nested) {
      collected.push(item);
    }
  }

  return collected;
}

/**
 * Builds an OpenAPI document by auto-discovering every router mounted via
 * `mount()` under `app`, optionally merged with explicit `options.routes`.
 * @param {Object} app - The Express app to discover routes from
 * @param {Object} [options={}] - The same options as {@link openapi}
 * @returns {Object} The OpenAPI document
 */
function fromApp(app, options = {}) {
  const discovered = collectFromRegistry(app, '', new Set());

  const extraRoutes = Array.isArray(options.routes) ? options.routes : [];
  const routes = discovered.concat(extraRoutes);

  const merged = Object.assign({}, options, { routes });
  return openapi(merged);
}

module.exports = openapi;
module.exports.openapi = openapi;
module.exports.mount = mount;
module.exports.fromApp = fromApp;
// Internal: lets builders register a sub-router (e.g. a single's `actions`)
// in the discovery registry so `fromApp()` surfaces it without a `mount()` call.
module.exports.recordMount = recordMount;
module.exports.buildResourceSchema = buildResourceSchema;
module.exports.sequelizeAttributeToSchema = sequelizeAttributeToSchema;
module.exports._internal = {
  collectFromRegistry,
  joinPaths,
  MOUNT_REGISTRY,
};
