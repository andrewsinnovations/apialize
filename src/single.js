const { single: baseSingle } = require('./operationHandler');
const utils = require('./utils');
const express = utils.express;
const apializeContext = utils.apializeContext;
const asyncHandler = utils.asyncHandler;
const defaultNotFound = utils.defaultNotFound;
const {
  ERROR_CODES,
  sendErrorResponse,
  describeThrownError,
  wasHandedOff,
} = require('./errorResponses');
const ensureLeadingSlash = utils.ensureLeadingSlash;
const ROUTE_HTTP_METHODS = utils.ROUTE_HTTP_METHODS;
const {
  normalizeId,
  applyEndpointConfiguration,
  mergeModelAndUserOptions,
  resolveInstanceConfig,
  resolveApializeContext,
} = require('./operationUtils');
const { resolveErrorLogger } = require('./logger');
const { OPTION_ALIASES, normalizeOptions, normalizeOptionsArray } = require('./optionAliases');

// Import operation handlers for related endpoints
const list = require('./list');
const search = require('./search');
const create = require('./create');
const update = require('./update');
const patch = require('./patch');
const destroy = require('./destroy');
const action = require('./action');
const openapi = require('./openapi');

/**
 * Sends the 500 for an error thrown in a related or member route, keeping the
 * route's existing default body unless `formatError` overrides it.
 * @param {Object} params - `req`, `res`, `formatError`, `logger`, `source`
 * @param {Error} err - The thrown error
 * @returns {Promise<void>}
 */
function sendRouteError(params, err) {
  const described = describeThrownError(err);
  return sendErrorResponse({
    res: params.res,
    req: params.req,
    next: params.next,
    formatError: params.formatError,
    logger: params.logger,
    operation: 'single',
    status: 500,
    code: (err && err.apializeCode) || ERROR_CODES.INTERNAL,
    message: described.message,
    cause: err,
    body: { success: false, error: getErrorMessage(err) },
  });
}

function getErrorMessage(err) {
  const isDevelopment = process.env.NODE_ENV === 'development';
  if (isDevelopment) {
    const errorMessage = err && err.message;
    const fallbackMessage = errorMessage || err;
    return String(fallbackMessage);
  }
  return 'Internal Error';
}

/**
 * Picks the options an endpoint nested under a single — a related operation or
 * a member route — inherits from that single. Only the cross-cutting gates
 * travel down (`authorize` and `error`), and only when the parent actually
 * resolved one, so a nested endpoint stays untouched when the parent set
 * neither. The parent's options are already the resolved ones, so an
 * instance-level default reaches the nested endpoint through them.
 * @param {Object} parentOptions - The single's resolved options
 * @returns {Object} The inheritable option subset
 */
function inheritedEndpointOptions(parentOptions) {
  const inherited = {};

  const hasOptions = parentOptions && typeof parentOptions === 'object';
  if (!hasOptions) {
    return inherited;
  }

  if (typeof parentOptions.authorize !== 'undefined') {
    inherited.authorize = parentOptions.authorize;
  }
  if (typeof parentOptions.error !== 'undefined') {
    inherited.error = parentOptions.error;
  }
  if (typeof parentOptions.formatError !== 'undefined') {
    inherited.formatError = parentOptions.formatError;
  }

  return inherited;
}

function validateRelatedConfig(relatedConfig) {
  const hasModel = relatedConfig.model;
  if (!hasModel) {
    throw new Error("Related model configuration must include a 'model' property");
  }
}

/**
 * Normalize through config: accepts either a Sequelize model or an object
 * with { model, attributes, where, ... }
 * @param {Model|Object} throughConfig - The through configuration
 * @returns {Object|null} Normalized { model, attributes, where, ... } or null
 */
function normalizeThroughConfig(throughConfig) {
  if (!throughConfig) {
    return null;
  }

  const isModel =
    typeof throughConfig === 'function' ||
    (throughConfig.tableName !== undefined && throughConfig.rawAttributes !== undefined);

  if (isModel) {
    return { model: throughConfig };
  }

  if (typeof throughConfig === 'object' && throughConfig.model) {
    return throughConfig;
  }

  return null;
}

/**
 * Coerce a value to match the type of a model field
 * @param {*} value - The value to coerce
 * @param {Object} model - The Sequelize model
 * @param {string} fieldName - The field name to match type against
 * @returns {*} The coerced value
 */
function coerceToFieldType(value, model, fieldName) {
  if (value == null) {
    return value;
  }

  const rawAttributes = model.rawAttributes || model.constructor?.rawAttributes;
  if (!rawAttributes || !rawAttributes[fieldName]) {
    return value;
  }

  const attribute = rawAttributes[fieldName];
  const attributeType = attribute.type;

  if (!attributeType) {
    return value;
  }

  const typeName = attributeType.key || attributeType.constructor?.name || '';

  if (
    typeName === 'INTEGER' ||
    typeName === 'BIGINT' ||
    typeName === 'TINYINT' ||
    typeName === 'SMALLINT' ||
    typeName === 'MEDIUMINT'
  ) {
    const parsed = parseInt(value, 10);
    return isNaN(parsed) ? value : parsed;
  }

  if (
    typeName === 'FLOAT' ||
    typeName === 'DOUBLE' ||
    typeName === 'REAL' ||
    typeName === 'DECIMAL'
  ) {
    const parsed = parseFloat(value);
    return isNaN(parsed) ? value : parsed;
  }

  if (typeName === 'BOOLEAN') {
    if (typeof value === 'boolean') return value;
    if (value === 'true' || value === '1' || value === 1) return true;
    if (value === 'false' || value === '0' || value === 0) return false;
    return value;
  }

  return value;
}

/**
 * Mounts the related-model endpoints configured on a single under
 * `/:param/<path>`. Each operation inherits the parent single's `authorize` and
 * `error` unless the related endpoint (or one of its per-operation blocks)
 * overrides them.
 * @param {Object} router - The single's router
 * @param {Object} parentModel - The parent Sequelize model
 * @param {Array} related - The related endpoint configurations
 * @param {String} parentIdMapping - The parent's id mapping
 * @param {Object} parentModelOptions - The parent's model options
 * @param {String} [parentParamName='id'] - The parent's route param name
 * @param {Function} [errorLogger] - The resolved logger for related-route errors
 * @param {Object} [parentOptions={}] - The single's resolved options
 */
function setupRelatedEndpoints(
  router,
  parentModel,
  related,
  parentIdMapping,
  parentModelOptions,
  parentParamName = 'id',
  errorLogger = resolveErrorLogger(),
  parentOptions = {},
) {
  const inheritedOptions = inheritedEndpointOptions(parentOptions);

  for (let i = 0; i < related.length; i++) {
    const relatedConfig = related[i];
    validateRelatedConfig(relatedConfig);

    const relatedModel = relatedConfig.model;
    const relatedOptions = normalizeOptions(relatedConfig.options || {}, OPTION_ALIASES);
    const relatedFormatError =
      relatedOptions.formatError !== undefined
        ? relatedOptions.formatError
        : inheritedOptions.formatError;
    const perOperation = relatedConfig.perOperation || {};
    const foreignKey = relatedConfig.foreignKey;
    const path = relatedConfig.path;
    const operations = relatedConfig.operations || ['list', 'get'];

    const endpointPath = path || modelNameToPath(relatedModel.name);

    const isUnderscored = relatedModel.options && relatedModel.options.underscored;
    const modelNameLower = relatedModel.name.toLowerCase();
    const defaultParamName = isUnderscored
      ? modelNameLower + '_id'
      : modelNameLower.charAt(0).toLowerCase() + relatedModel.name.slice(1) + 'Id';
    const relatedParamName = relatedConfig.paramName || defaultParamName;

    const relatedForeignKey = foreignKey || parentModel.name.toLowerCase() + '_id';

    const extractParentIdFromStored = function (req) {
      const hasApializeParentId = req.apialize && req.apialize.parentId != null;
      if (hasApializeParentId) {
        return req.apialize.parentId;
      }
      return null;
    };

    const extractParentIdFromParams = function (req, effectiveParamName) {
      const hasParamWithName = req.params && req.params[effectiveParamName] != null;
      if (hasParamWithName) {
        return req.params[effectiveParamName];
      }

      const hasIdParam = req.params && req.params['id'] != null;
      if (hasIdParam) {
        return req.params['id'];
      }

      return null;
    };

    const extractParentIdByPreference = function (req, effectiveParamName, useStoredFirst) {
      if (useStoredFirst) {
        const storedId = extractParentIdFromStored(req);
        if (storedId != null) {
          return storedId;
        }
        return extractParentIdFromParams(req, effectiveParamName);
      } else {
        const paramId = extractParentIdFromParams(req, effectiveParamName);
        if (paramId != null) {
          return paramId;
        }
        return extractParentIdFromStored(req);
      }
    };

    const findParentById = async function (parentParamId) {
      const effectiveIdMapping = parentIdMapping || 'id';
      const needsMapping = effectiveIdMapping !== 'id';

      if (!needsMapping) {
        return coerceToFieldType(parentParamId, parentModel, 'id');
      }

      const where = {};
      where[effectiveIdMapping] = parentParamId;
      const queryOptions = Object.assign(
        {
          where: where,
          attributes: ['id'],
        },
        parentModelOptions || {},
      );

      try {
        const effectiveParentModel = applyEndpointConfiguration(parentModel, parentModelOptions);

        const parent = await effectiveParentModel.findOne(queryOptions);
        const hasParent = parent;
        if (!hasParent) {
          return null;
        }

        const hasGetMethod = parent.get;
        const rawId = hasGetMethod ? parent.get('id') : parent.id;

        return coerceToFieldType(rawId, parentModel, 'id');
      } catch (_error) {
        return null;
      }
    };

    const resolveParentInternalId = async function (req, currentParamName, preferStored) {
      const effectiveParamName =
        typeof currentParamName === 'string' ? currentParamName : parentParamName;
      const useStoredFirst = Boolean(preferStored);

      const parentParamId = extractParentIdByPreference(req, effectiveParamName, useStoredFirst);

      const hasParentId = parentParamId;
      if (!hasParentId) {
        return null;
      }

      return await findParentById(parentParamId);
    };

    const initializeApializeContext = function (req) {
      if (!req.apialize) {
        req.apialize = {};
      }
      if (!req.apialize.options) {
        req.apialize.options = {};
      }
      if (!req.apialize.options.where) {
        req.apialize.options.where = {};
      }
    };

    const parentFilterMiddlewareFactory = function (paramName, preferStoredArg) {
      const effectiveParamName = typeof paramName === 'string' ? paramName : parentParamName;
      const preferStoredVal = Boolean(preferStoredArg);

      return asyncHandler(async function (req, res, next) {
        initializeApializeContext(req);

        req.apialize.options.where = {};

        const parentInternalId = await resolveParentInternalId(
          req,
          effectiveParamName,
          preferStoredVal,
        );

        const hasParentId = parentInternalId !== null && typeof parentInternalId !== 'undefined';

        if (hasParentId) {
          const throughNormalized = normalizeThroughConfig(relatedConfig.through);

          if (throughNormalized) {
            if (!req.apialize.options.include) {
              req.apialize.options.include = [];
            }

            const throughWhere = Object.assign({}, throughNormalized.where || {}, {
              [relatedForeignKey]: parentInternalId,
            });

            const throughInclude = {
              model: throughNormalized.model,
              where: throughWhere,
              required: true,
              attributes: throughNormalized.attributes || [],
            };

            if (relatedConfig.as) {
              throughInclude.as = relatedConfig.as;
            }

            req.apialize.options.include.push(throughInclude);
          } else {
            req.apialize.options.where[relatedForeignKey] = parentInternalId;
          }
        } else {
          const throughNormalizedNone = normalizeThroughConfig(relatedConfig.through);

          if (throughNormalizedNone) {
            if (!req.apialize.options.include) {
              req.apialize.options.include = [];
            }

            const throughWhere = Object.assign({}, throughNormalizedNone.where || {}, {
              [relatedForeignKey]: '__apialize_none__',
            });

            const throughInclude = {
              model: throughNormalizedNone.model,
              where: throughWhere,
              required: true,
              attributes: throughNormalizedNone.attributes || [],
            };

            if (relatedConfig.as) {
              throughInclude.as = relatedConfig.as;
            }

            req.apialize.options.include.push(throughInclude);
          } else {
            req.apialize.options.where[relatedForeignKey] = '__apialize_none__';
          }
        }

        next();
      });
    };

    const isWriteMethod = function (method) {
      const writeMethods = ['POST', 'PUT', 'PATCH'];
      return writeMethods.indexOf(method) !== -1;
    };

    const initializeApializeValues = function (req) {
      if (!req.apialize) {
        req.apialize = {};
      }
      if (!req.apialize.values) {
        req.apialize.values = {};
      }
    };

    const setForeignKeyMiddlewareFactory = function (paramName, preferStoredArg) {
      const effectiveParamName = typeof paramName === 'string' ? paramName : parentParamName;
      const preferStoredVal = Boolean(preferStoredArg);

      return asyncHandler(async function (req, res, next) {
        const isWrite = isWriteMethod(req.method);
        if (isWrite) {
          initializeApializeValues(req);

          const parentInternalId = await resolveParentInternalId(
            req,
            effectiveParamName,
            preferStoredVal,
          );

          const hasParentId = parentInternalId != null;
          if (!hasParentId) {
            return defaultNotFound(res, {
              req,
              next,
              formatError: relatedFormatError,
              logger: errorLogger,
              operation: 'single',
            });
          }

          const coercedFkValue = coerceToFieldType(
            parentInternalId,
            relatedModel,
            relatedForeignKey,
          );
          req.apialize.values[relatedForeignKey] = coercedFkValue;
        }
        next();
      });
    };

    const parentFilterForRead = parentFilterMiddlewareFactory(parentParamName, false);
    const parentFilterForWrite = parentFilterMiddlewareFactory(parentParamName, true);

    const getRelatedMiddleware = function (relatedOptions) {
      const isArrayMiddleware = Array.isArray(relatedOptions.middleware);
      if (isArrayMiddleware) {
        return relatedOptions.middleware;
      }
      return [];
    };

    const getOperationConfig = function (perOperation, opName) {
      const hasOperationConfig = perOperation && perOperation[opName];
      if (hasOperationConfig) {
        return perOperation[opName];
      }
      return {};
    };

    const isWriteOperation = function (opName) {
      const writeOperations = ['post', 'put', 'patch', 'delete'];
      return writeOperations.indexOf(opName) !== -1;
    };

    const getOperationMiddleware = function (op) {
      const isArrayMiddleware = Array.isArray(op.middleware);
      if (isArrayMiddleware) {
        return op.middleware;
      }
      return [];
    };

    const mergeMiddleware = function (baseMiddleware, operationMiddleware) {
      const merged = [];

      for (let i = 0; i < baseMiddleware.length; i++) {
        merged.push(baseMiddleware[i]);
      }

      for (let i = 0; i < operationMiddleware.length; i++) {
        merged.push(operationMiddleware[i]);
      }

      return merged;
    };

    const resolveOpConfig = function (opName) {
      // Per-operation blocks are user-written options, so they carry the same
      // deprecated names as any other option object.
      const op = normalizeOptions(getOperationConfig(perOperation, opName), OPTION_ALIASES);
      const isWrite = isWriteOperation(opName);

      const opMiddleware = getOperationMiddleware(op);
      const relatedMiddleware = getRelatedMiddleware(relatedOptions);
      const mergedMiddleware = mergeMiddleware(relatedMiddleware, opMiddleware);

      const mergedOptions = Object.assign({}, inheritedOptions, relatedOptions, op);
      mergedOptions.middleware = mergedMiddleware;

      const allowBulkDelete = typeof op.allowBulkDelete === 'boolean' ? op.allowBulkDelete : false;

      return {
        options: mergedOptions,
        modelOptions: op.modelOptions || relatedOptions.modelOptions || {},
        idMapping: op.idMapping || relatedOptions.idMapping || 'id',
        middleware: mergedMiddleware,
        allowBulkDelete: allowBulkDelete,

        parentFilterForRead: isWrite ? null : parentFilterForRead,
        parentFilterForWrite: isWrite ? parentFilterForWrite : null,
        setForeignKeyMiddleware: isWrite
          ? setForeignKeyMiddlewareFactory(parentParamName, true)
          : null,
      };
    };

    const relatedRouter = express.Router({ mergeParams: true });

    const storeParentIdMiddleware = function (req, _res, next) {
      req.apialize = req.apialize || {};
      req.apialize.parentId = req.params[parentParamName];
      next();
    };

    const hasOperation = function (operations, operationName) {
      return operations.indexOf(operationName) !== -1;
    };

    const hasListOperation = hasOperation(operations, 'list');
    if (hasListOperation) {
      const {
        options: listOptions,
        modelOptions: listModelOptions,
        parentFilterForRead,
      } = resolveOpConfig('list');
      const relatedListRouter = list(relatedModel, listOptions, listModelOptions);

      if (parentFilterForRead) {
        relatedRouter.use('/', parentFilterForRead, relatedListRouter);
      } else {
        relatedRouter.use('/', relatedListRouter);
      }
    }

    const hasSearchOperation = hasOperation(operations, 'search');
    if (hasSearchOperation) {
      const {
        options: searchOptions,
        modelOptions: searchModelOptions,
        parentFilterForRead,
      } = resolveOpConfig('search');
      const relatedSearchRouter = search(relatedModel, searchOptions, searchModelOptions);

      if (parentFilterForRead) {
        relatedRouter.use('/', parentFilterForRead, relatedSearchRouter);
      } else {
        relatedRouter.use('/', relatedSearchRouter);
      }
    }

    const hasPostOperation = hasOperation(operations, 'post');
    const hasCreateOperation = hasOperation(operations, 'create');
    const hasCreateOrPost = hasPostOperation || hasCreateOperation;

    if (hasCreateOrPost) {
      const {
        options: createOptions,
        modelOptions: postModelOptions,
        parentFilterForWrite,
        setForeignKeyMiddleware,
      } = resolveOpConfig('post');
      const relatedCreateRouter = create(relatedModel, createOptions, postModelOptions);

      const writeMiddleware = [];
      if (parentFilterForWrite) writeMiddleware.push(parentFilterForWrite);
      if (setForeignKeyMiddleware) writeMiddleware.push(setForeignKeyMiddleware);

      if (writeMiddleware.length > 0) {
        relatedRouter.use('/', ...writeMiddleware, relatedCreateRouter);
      } else {
        relatedRouter.use('/', relatedCreateRouter);
      }
    }

    const hasGetOperation = hasOperation(operations, 'get');
    if (hasGetOperation) {
      const {
        options: getOptions,
        modelOptions: getModelOptions,
        idMapping: relatedIdMapping,
        parentFilterForRead,
      } = resolveOpConfig('get');

      const childSingleOptions = Object.assign({}, getOptions);
      childSingleOptions.paramName = relatedParamName;
      childSingleOptions.idMapping = relatedIdMapping;

      const hasRelatedConfig = Array.isArray(relatedConfig.related);
      childSingleOptions.related = hasRelatedConfig ? relatedConfig.related : [];

      const childSingleRouter = single(relatedModel, childSingleOptions, getModelOptions);

      const nested = express.Router({ mergeParams: true });
      const storeRelatedParentIdMiddleware = function (req, _res, next) {
        req.apialize = req.apialize || {};
        req.apialize.parentId = req.params[relatedParamName];
        next();
      };

      const nestedMiddleware = [];
      if (parentFilterForRead) nestedMiddleware.push(parentFilterForRead);
      nestedMiddleware.push(storeRelatedParentIdMiddleware);
      nestedMiddleware.push(childSingleRouter);

      nested.use('/', ...nestedMiddleware);
      relatedRouter.use('/', nested);
    }

    const hasPutOperation = hasOperation(operations, 'put');
    const hasUpdateOperation = hasOperation(operations, 'update');
    const hasUpdateOrPut = hasPutOperation || hasUpdateOperation;

    if (hasUpdateOrPut) {
      const {
        options: updateOptions,
        modelOptions: putModelOptions,
        parentFilterForWrite,
        setForeignKeyMiddleware,
      } = resolveOpConfig('put');
      const relatedUpdateRouter = update(relatedModel, updateOptions, putModelOptions || {});

      const writeMiddleware = [storeParentIdMiddleware];
      if (parentFilterForWrite) writeMiddleware.push(parentFilterForWrite);
      if (setForeignKeyMiddleware) writeMiddleware.push(setForeignKeyMiddleware);

      relatedRouter.use('/', ...writeMiddleware, relatedUpdateRouter);
    }

    const hasPatchOperation = hasOperation(operations, 'patch');
    if (hasPatchOperation) {
      const {
        options: patchOptions,
        modelOptions: patchModelOptions,
        parentFilterForWrite,
        setForeignKeyMiddleware,
      } = resolveOpConfig('patch');
      const relatedPatchRouter = patch(relatedModel, patchOptions, patchModelOptions || {});

      const writeMiddleware = [storeParentIdMiddleware];
      if (parentFilterForWrite) writeMiddleware.push(parentFilterForWrite);
      if (setForeignKeyMiddleware) writeMiddleware.push(setForeignKeyMiddleware);

      relatedRouter.use('/', ...writeMiddleware, relatedPatchRouter);
    }

    const hasDeleteOperation = hasOperation(operations, 'delete');
    const hasDestroyOperation = hasOperation(operations, 'destroy');
    const hasDeleteOrDestroy = hasDeleteOperation || hasDestroyOperation;

    if (hasDeleteOrDestroy) {
      const {
        options: destroyOptions,
        modelOptions: deleteModelOptions,
        parentFilterForWrite,
        setForeignKeyMiddleware,
      } = resolveOpConfig('delete');
      const relatedDestroyRouter = destroy(relatedModel, destroyOptions, deleteModelOptions || {});

      const writeMiddleware = [storeParentIdMiddleware];
      if (parentFilterForWrite) writeMiddleware.push(parentFilterForWrite);
      if (setForeignKeyMiddleware) writeMiddleware.push(setForeignKeyMiddleware);

      relatedRouter.use('/', ...writeMiddleware, relatedDestroyRouter);

      const {
        modelOptions: bulkDelModelOptions,
        idMapping: bulkDelIdMapping,
        middleware: bulkDelMiddleware,
        allowBulkDelete,
        parentFilterForWrite: bulkDelParentFilter,
      } = resolveOpConfig('delete');

      const shouldAllowBulkDelete = allowBulkDelete;
      if (shouldAllowBulkDelete) {
        const isConfirmed = function (queryParams) {
          const query = queryParams || {};
          const confirmVal = String(query.confirm).toLowerCase();
          const confirmValues = ['true', '1', 'yes', 'y'];
          return confirmValues.indexOf(confirmVal) !== -1;
        };

        const getBaseWhere = function (req) {
          const hasApializeOptions =
            req.apialize && req.apialize.options && req.apialize.options.where;
          const baseWhere = hasApializeOptions ? req.apialize.options.where : {};

          const hasConfirmProperty = Object.prototype.hasOwnProperty.call(baseWhere, 'confirm');
          if (hasConfirmProperty) {
            delete baseWhere.confirm;
          }

          return baseWhere;
        };

        const extractIdsFromRows = function (rows, idMapping) {
          const ids = [];

          for (let i = 0; i < rows.length; i++) {
            const row = rows[i];
            const hasRow = row;
            if (!hasRow) {
              continue;
            }

            const hasGetMethod = typeof row.get === 'function';
            if (hasGetMethod) {
              ids.push(row.get(idMapping));
            } else {
              ids.push(row[idMapping]);
            }
          }

          return ids;
        };

        const bulkDelRouteMiddleware = [storeParentIdMiddleware];
        if (bulkDelParentFilter) {
          bulkDelRouteMiddleware.push(bulkDelParentFilter);
        }
        bulkDelRouteMiddleware.push(apializeContext);
        bulkDelRouteMiddleware.push(...bulkDelMiddleware);

        relatedRouter.delete(
          '/',
          ...bulkDelRouteMiddleware,
          asyncHandler(async (req, res, next) => {
            const confirmed = isConfirmed(req.query);
            const baseWhere = getBaseWhere(req);

            const findOptions = Object.assign({}, bulkDelModelOptions, {
              where: baseWhere,
              attributes: [bulkDelIdMapping],
            });

            const rows = await relatedModel.findAll(findOptions);
            const ids = extractIdsFromRows(rows, bulkDelIdMapping);

            const needsConfirmation = !confirmed;
            if (needsConfirmation) {
              return res.json({ success: true, confirmRequired: true, ids });
            }

            try {
              const destroyOptions = Object.assign({}, bulkDelModelOptions, {
                where: baseWhere,
              });
              const deleted = await relatedModel.destroy(destroyOptions);
              return res.json({ success: true, deleted, ids });
            } catch (err) {
              try {
                await errorLogger(err, {
                  operation: 'destroy',
                  source: 'bulk-delete',
                  req,
                  res,
                });
              } catch (_loggingError) {}
              return sendRouteError(
                { req, res, next, formatError: relatedFormatError, logger: errorLogger },
                err,
              );
            }
          }),
        );
      }
    }
    relatedRouter.use(function (err, req, res, next) {
      if (wasHandedOff(err)) {
        return next(err);
      }
      Promise.resolve(
        errorLogger(err, {
          operation: 'single',
          source: 'related-route',
          req,
          res,
        }),
      ).catch(() => {});
      return sendRouteError(
        { req, res, next, formatError: relatedFormatError, logger: errorLogger },
        err,
      );
    });
    router.use(`/:${parentParamName}/${endpointPath}`, relatedRouter);
  }
}

function modelNameToPath(modelName) {
  const snakeCase = modelName
    .replace(/([A-Z])/g, '_$1')
    .toLowerCase()
    .replace(/^_/, '');
  return pluralize(snakeCase);
}

function endsWithY(word) {
  return word.endsWith('y');
}

function endsWithSpecialChars(word) {
  const specialEndings = ['s', 'sh', 'ch', 'x', 'z'];

  for (let i = 0; i < specialEndings.length; i++) {
    const ending = specialEndings[i];
    const hasEnding = word.endsWith(ending);
    if (hasEnding) {
      return true;
    }
  }

  return false;
}

function pluralize(word) {
  const hasYEnding = endsWithY(word);
  if (hasYEnding) {
    return word.slice(0, -1) + 'ies';
  }

  const hasSpecialEnding = endsWithSpecialChars(word);
  if (hasSpecialEnding) {
    return word + 'es';
  }

  return word + 's';
}

function extractMiddlewareFunctions(middleware) {
  const isArrayMiddleware = Array.isArray(middleware);
  if (!isArrayMiddleware) {
    return [];
  }

  const functions = [];
  for (let i = 0; i < middleware.length; i++) {
    const item = middleware[i];
    const isFunction = typeof item === 'function';
    if (isFunction) {
      functions.push(item);
    }
  }

  return functions;
}

function extractStringOption(options, key, defaultValue) {
  const value = options[key];
  const isString = typeof value === 'string';
  if (isString) {
    return value;
  }
  return defaultValue;
}

function extractArrayOption(options, key) {
  const value = options[key];
  const isArray = Array.isArray(value);
  if (isArray) {
    return value;
  }
  return [];
}

/**
 * Mounts the custom member routes configured on a single under
 * `/:param/<path>`. Each route inherits the parent single's `authorize` and
 * `error` unless it declares its own.
 * @param {Object} router - The single's router
 * @param {Object} model - The Sequelize model
 * @param {Array} memberRoutes - The member route configurations
 * @param {String} paramName - The single's route param name
 * @param {String} idMapping - The single's id mapping
 * @param {Object} modelOptions - The single's model options
 * @param {Object} options - The single's resolved options
 */
function setupMemberRoutes(
  router,
  model,
  memberRoutes,
  paramName,
  idMapping,
  modelOptions,
  options,
) {
  const middleware = extractArrayOption(options, 'middleware');
  const inline = extractMiddlewareFunctions(middleware);
  const inheritedOptions = inheritedEndpointOptions(options);

  const convertToPlainObject = function (recordPayload) {
    const isObject = recordPayload && typeof recordPayload === 'object';
    if (!isObject) {
      return recordPayload;
    }

    const hasGetMethod = recordPayload.get;
    if (hasGetMethod) {
      return recordPayload.get({ plain: true });
    }

    return Object.assign({}, recordPayload);
  };

  const setupApializeContext = function (req, paramValue, idMapping) {
    req.apialize.id = paramValue;

    if (!req.apialize.where) {
      req.apialize.where = {};
    }

    const whereNotSet = typeof req.apialize.where[idMapping] === 'undefined';
    if (whereNotSet) {
      req.apialize.where[idMapping] = paramValue;
    }
  };

  const buildQueryOptions = function (req, modelOptions) {
    req.apialize.options = Object.assign({}, modelOptions, req.apialize.options || {});

    const modelWhere = (modelOptions && modelOptions.where) || {};
    const reqOptionsWhere = (req.apialize.options && req.apialize.options.where) || {};
    const fullWhere = Object.assign({}, modelWhere, reqOptionsWhere, req.apialize.where);

    req.apialize.options.where = fullWhere;
  };

  const initializeApializeForLoad = function (req) {
    req.apialize = req.apialize || {};
    req.apialize.where = req.apialize.where || {};
  };

  const loadSingleRecord = async function (req, res, next, errorOptions) {
    const paramValue = req.params[paramName];
    initializeApializeForLoad(req);

    setupApializeContext(req, paramValue, idMapping);
    buildQueryOptions(req, modelOptions);

    try {
      const effectiveModel = applyEndpointConfiguration(model, modelOptions);

      const result = await effectiveModel.findOne(req.apialize.options);
      const hasResult = result != null;
      if (!hasResult) {
        return defaultNotFound(
          res,
          Object.assign({ req, next, context: req.apialize, operation: 'single' }, errorOptions),
        );
      }

      let recordPayload = convertToPlainObject(result);
      recordPayload = normalizeId(recordPayload, idMapping);

      req.apialize.rawRecord = result;
      req.apialize.record = recordPayload;
      req.apialize.singlePayload = { success: true, record: recordPayload };

      if (model && model.sequelize && model.sequelize.models) {
        req.apialize.models = model.sequelize.models;
      }

      return next();
    } catch (err) {
      return next(err);
    }
  };

  const validateRoute = function (route, index) {
    const isValidRoute = route && typeof route === 'object' && typeof route.handler === 'function';
    if (!isValidRoute) {
      throw new Error(
        `[Apialize] memberRoutes[${index}] must be an object with a 'handler' function and a 'path' string`,
      );
    }
  };

  const validateRouteMethod = function (route, index, allowedMethods) {
    const method = String(route.method || 'get').toLowerCase();
    const isAllowedMethod = allowedMethods.indexOf(method) !== -1;
    if (!isAllowedMethod) {
      throw new Error(
        `[Apialize] memberRoutes[${index}].method must be one of ${allowedMethods.join(', ')}`,
      );
    }
    return method;
  };

  const validateRoutePath = function (route, index) {
    const subPath = ensureLeadingSlash(route.path || '');
    const hasValidPath = subPath;
    if (!hasValidPath) {
      throw new Error(
        `[Apialize] memberRoutes[${index}] requires a non-empty 'path' (e.g., 'stats' or '/stats')`,
      );
    }
    return subPath;
  };

  const getRouteMiddleware = function (route) {
    const isArrayMiddleware = Array.isArray(route.middleware);
    if (isArrayMiddleware) {
      return route.middleware;
    }
    return [];
  };

  /**
   * Resolves the gate for a route: its own `authorize` when it declares one,
   * otherwise the one inherited from the parent single.
   * @param {Object} route - The member route configuration
   * @param {Number} index - The route's position, for error messages
   * @returns {Function|undefined} The gate, or undefined when there is none
   */
  const resolveRouteAuthorize = function (route, index) {
    const authorize = route.authorize !== undefined ? route.authorize : inheritedOptions.authorize;

    const hasInvalidGate = authorize !== undefined && typeof authorize !== 'function';
    if (hasInvalidGate) {
      throw new Error(`[Apialize] memberRoutes[${index}] authorize must be a function`);
    }

    return authorize;
  };

  /**
   * Builds the gate middleware that runs before the record loads. A falsy
   * return denies the call, so an accidental `undefined` fails closed.
   * @param {Function} authorize - The resolved gate
   * @returns {Array} The middleware to splice into the route, possibly empty
   */
  const buildAuthorizeMiddleware = function (authorize, errorOptions) {
    if (typeof authorize !== 'function') {
      return [];
    }

    return [
      asyncHandler(async function (req, res, next) {
        const context = req.apialize || {};
        const allowed = await authorize(req, context);
        if (!allowed) {
          return sendErrorResponse(
            Object.assign({ res, req, next, context, operation: 'single' }, errorOptions, {
              status: 403,
              code: ERROR_CODES.FORBIDDEN,
              message: 'Forbidden',
            }),
          );
        }
        return next();
      }),
    ];
  };

  /**
   * Builds the route's error middleware, funnelling anything thrown by the
   * gate, the record load, the route middleware or the handler through the
   * route's own `error` handler — or the one inherited from the single.
   * @param {Object} route - The member route configuration
   * @returns {Function} An Express error handler
   */
  const buildErrorMiddleware = function (route) {
    const errorOption = route.error !== undefined ? route.error : inheritedOptions.error;
    const errorLogger = resolveErrorLogger(errorOption);

    return function (err, req, res, next) {
      if (wasHandedOff(err)) {
        return next(err);
      }
      Promise.resolve(
        errorLogger(err, {
          operation: 'single',
          source: 'member-route',
          req,
          res,
        }),
      ).catch(() => {});

      return sendRouteError(
        { req, res, next, formatError: resolveRouteFormatError(route), logger: errorLogger },
        err,
      );
    };
  };

  /**
   * The route's own `formatError`, or the one inherited from the single.
   * @param {Object} route - The member route configuration
   * @returns {Function|undefined} The hook
   */
  const resolveRouteFormatError = function (route) {
    return route.formatError !== undefined ? route.formatError : inheritedOptions.formatError;
  };

  const allowedMethods = ROUTE_HTTP_METHODS;

  for (let i = 0; i < memberRoutes.length; i++) {
    const route = memberRoutes[i];

    validateRoute(route, i);
    const method = validateRouteMethod(route, i, allowedMethods);
    const subPath = validateRoutePath(route, i);

    const fullPath = `/:${paramName}${subPath}`;
    const perRouteMiddleware = getRouteMiddleware(route);
    const errorOptions = {
      formatError: resolveRouteFormatError(route),
      logger: resolveErrorLogger(route.error !== undefined ? route.error : inheritedOptions.error),
    };
    const authorizeMiddleware = buildAuthorizeMiddleware(
      resolveRouteAuthorize(route, i),
      errorOptions,
    );

    router[method](
      fullPath,
      apializeContext,
      ...authorizeMiddleware,
      ...inline,
      asyncHandler((req, res, next) => loadSingleRecord(req, res, next, errorOptions)),
      ...perRouteMiddleware,
      asyncHandler(async (req, res) => {
        const context = req.apialize || {};
        const handlerOutput = await route.handler(req, res, context);
        const responseNotSent = !res.headersSent;
        if (responseNotSent) {
          const hasOutput = typeof handlerOutput !== 'undefined';
          if (hasOutput) {
            return res.json(handlerOutput);
          }
          return res.json(req.apialize.singlePayload);
        }
      }),
      buildErrorMiddleware(route),
    );
  }
}

/**
 * Mounts the `actions` array declared on a single. Each entry is built into an
 * `action` sub-router under the single's param path (`/:param/<entry.path>`).
 * Entries inherit the parent single's `authorize`, scoped `load`, `idMapping`,
 * `paramName`, `error` and instance defaults unless they override them.
 * @param {Object} router - The single's router
 * @param {Object} model - The Sequelize model
 * @param {Array} actions - The action entries
 * @param {String} paramName - The single's param name
 * @param {String} idMapping - The single's id mapping
 * @param {Object} modelOptions - Endpoint model options
 * @param {Object} options - The merged single options (parent defaults)
 * @param {Object} instanceConfig - Instance-level defaults
 */
function setupActions(
  router,
  model,
  actions,
  paramName,
  idMapping,
  modelOptions,
  options,
  instanceConfig,
) {
  for (let i = 0; i < actions.length; i++) {
    const entry = actions[i];

    const isValidEntry = entry && typeof entry === 'object';
    if (!isValidEntry) {
      throw new Error(`[action] actions[${i}] must be an object with a 'handler' and a 'path'`);
    }

    const entryParamName = entry.paramName || paramName;
    const entrySubPath = ensureLeadingSlash(entry.path || '');
    if (!entrySubPath) {
      throw new Error(`[action] actions[${i}] requires a non-empty 'path'`);
    }

    const fullPath = `/:${entryParamName}${entrySubPath}`;

    const inheritedAuthorize = entry.authorize !== undefined ? entry.authorize : options.authorize;
    const inheritedLoad = entry.load !== undefined ? entry.load : options.load;

    const actionOptions = Object.assign({}, entry, {
      path: fullPath,
      paramName: entryParamName,
      idMapping: entry.idMapping || idMapping,
      authorize: inheritedAuthorize,
      load: inheritedLoad,
      error: entry.error !== undefined ? entry.error : options.error,
      formatError: entry.formatError !== undefined ? entry.formatError : options.formatError,
    });

    const actionRouter = action(model, actionOptions, modelOptions, instanceConfig);

    router.use('/', actionRouter);

    if (openapi && typeof openapi.recordMount === 'function') {
      openapi.recordMount(router, '/', actionRouter);
    }
  }
}

function single(model, options = {}, modelOptions = {}, instanceConfig = {}) {
  const instanceOptions = resolveInstanceConfig(instanceConfig, 'single');
  const context = resolveApializeContext(options, instanceOptions);
  const mergedOptions = mergeModelAndUserOptions(
    model,
    options,
    'single',
    context,
    instanceOptions,
  );

  const router = baseSingle(model, mergedOptions, modelOptions, instanceConfig);

  const idMapping = extractStringOption(mergedOptions, 'idMapping', 'id');
  const paramName = extractStringOption(mergedOptions, 'paramName', 'id');
  // The entries of these three arrays are option objects in their own right and
  // may use the deprecated names, so each is normalized before it is read.
  const related = normalizeOptionsArray(extractArrayOption(mergedOptions, 'related'));
  const memberRoutes = normalizeOptionsArray(extractArrayOption(mergedOptions, 'memberRoutes'));
  const actions = normalizeOptionsArray(extractArrayOption(mergedOptions, 'actions'));

  const hasMemberRoutes = Array.isArray(memberRoutes) && memberRoutes.length > 0;
  if (hasMemberRoutes) {
    setupMemberRoutes(
      router,
      model,
      memberRoutes,
      paramName,
      idMapping,
      modelOptions,
      mergedOptions,
    );
  }

  const hasActions = Array.isArray(actions) && actions.length > 0;
  if (hasActions) {
    setupActions(
      router,
      model,
      actions,
      paramName,
      idMapping,
      modelOptions,
      mergedOptions,
      instanceConfig,
    );
  }

  const hasRelatedEndpoints = Array.isArray(related) && related.length > 0;
  if (hasRelatedEndpoints) {
    setupRelatedEndpoints(
      router,
      model,
      related,
      idMapping,
      modelOptions,
      paramName,
      resolveErrorLogger(mergedOptions.error),
      mergedOptions,
    );
  }

  return router;
}

module.exports = single;
