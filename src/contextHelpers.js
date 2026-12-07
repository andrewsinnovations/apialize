const { warnOnce } = require('./logger');

/**
 * @typedef {Object} RequestWithApialize
 * @property {Object} apialize
 * @property {Object} apialize.options
 * @property {Object} apialize.options.where
 * @property {Object} apialize.values
 * @property {Object} _req
 * @property {Object} _model
 * @property {Object} _ctx
 */

/**
 * Ensures the request has the required apialize structure.
 * @param {RequestWithApialize} req - The request object
 * @throws {Error} If the request is not valid or missing apialize property
 */
function ensureApializeStructure(req) {
  if (!req || !req.apialize) {
    throw new Error('Helper must be called on req.apialize object');
  }

  if (!req.apialize.options) {
    req.apialize.options = {};
  }

  if (!req.apialize.options.where) {
    req.apialize.options.where = {};
  }
}

/**
 * How applyWhere adds a condition.
 * - and (default): the condition is ANDed in through the top-level Op.and
 *   list, apart from the key, so nothing applied later (a client's query
 *   parameter, another applyWhere, removeWhere on the key) can widen it. Only
 *   replaceWhere, which replaces the whole where clause, removes it.
 * - fallback: the condition is stored under its key, only if the key is not
 *   set yet. A client's query parameter on a column it may filter sets the key
 *   first, so the client's value wins; server code can later change it with
 *   removeWhere + applyWhere. Never use it for access control on a column
 *   clients may filter on.
 * @type {String[]}
 */
const APPLY_WHERE_MODES = ['and', 'fallback'];
const APPLY_WHERE_OPTION_KEYS = ['mode'];

/**
 * Validates applyWhere's options and returns the mode.
 * @param {String} helperName - The helper name, for error messages
 * @param {Object} [options] - The options passed by the caller
 * @returns {String} The mode
 * @throws {Error} If the options are not an object, have an unknown key, or
 *   name an unknown mode
 */
function resolveApplyWhereMode(helperName, options) {
  if (options === undefined || options === null) {
    return 'and';
  }
  if (typeof options !== 'object' || Array.isArray(options)) {
    throw new Error(`${helperName}: options must be an object, such as { mode: 'and' }`);
  }
  const keys = Object.keys(options);
  for (let i = 0; i < keys.length; i++) {
    if (APPLY_WHERE_OPTION_KEYS.indexOf(keys[i]) === -1) {
      throw new Error(
        `${helperName}: unknown option '${keys[i]}'. Supported options: ${APPLY_WHERE_OPTION_KEYS.join(', ')}`,
      );
    }
  }
  const mode = options.mode === undefined ? 'and' : options.mode;
  if (mode === 'replace') {
    throw new Error(
      `${helperName}: there is no 'replace' mode. To change a condition set with ` +
        "{ mode: 'fallback' } or by a query parameter, call removeWhere(key) first, then applyWhere.",
    );
  }
  if (APPLY_WHERE_MODES.indexOf(mode) === -1) {
    throw new Error(
      `${helperName}: unknown mode '${String(mode)}'. Use one of: ${APPLY_WHERE_MODES.map(m => `'${m}'`).join(', ')}`,
    );
  }
  return mode;
}

/**
 * Resolves the Sequelize operators, from the model when there is one.
 * Sequelize defines its operators with Symbol.for, so they match across
 * copies of the package.
 * @param {Object} [model] - Sequelize model
 * @returns {Object} Sequelize Op
 */
function getOp(model) {
  const seq = model && model.sequelize;
  if (seq && seq.constructor && seq.constructor.Op) {
    return seq.constructor.Op;
  }
  return require('sequelize').Op;
}

/**
 * The own string and symbol keys of a where object (Sequelize operators such
 * as Op.or are symbol keys).
 * @param {Object} where - A where object
 * @returns {Array<String|Symbol>} Its keys
 */
function whereKeys(where) {
  return Object.keys(where).concat(Object.getOwnPropertySymbols(where));
}

/**
 * Adds a condition to the where clause's top-level Op.and list, leaving any
 * existing condition for the same key in place. The list is replaced, not
 * pushed to, in case it is shared with other options.
 * @param {Object} where - The where clause to change
 * @param {Object} Op - Sequelize operators
 * @param {String|Symbol} key - The key of the condition
 * @param {*} value - The condition's value
 */
function andCondition(where, Op, key, value) {
  const existing = where[Op.and];
  let list = [];
  if (Array.isArray(existing)) {
    list = existing.slice();
  } else if (existing !== undefined) {
    list = [existing];
  }
  list.push({ [key]: value });
  where[Op.and] = list;
}

/**
 * ANDs every condition of `additional` (string and symbol keys) into `where`
 * through its top-level Op.and list.
 * @param {Object} where - The where clause to change
 * @param {Object} additional - The conditions to add
 * @param {Object} Op - Sequelize operators
 */
function andWhereInto(where, additional, Op) {
  const keys = whereKeys(additional);
  for (let i = 0; i < keys.length; i++) {
    andCondition(where, Op, keys[i], additional[keys[i]]);
  }
}

/**
 * Adds where conditions to the request's query.
 *
 * By default ('and') each condition is ANDed in through Op.and, so it can only
 * narrow the result: neither a condition already under the same key (from a
 * query parameter or earlier code) nor anything applied later can widen it.
 * With { mode: 'fallback' } a condition is stored under its key only if the
 * key is not set yet; whatever set it first wins.
 *
 * @this {RequestWithApialize}
 * @param {Object} additionalWhere - The where conditions to apply
 * @param {Object} [options] - Options
 * @param {'and'|'fallback'} [options.mode='and'] - How to add the conditions
 * @returns {Object} The merged where conditions
 */
function applyWhere(additionalWhere, options) {
  const req = this._req;
  const mode = resolveApplyWhereMode('applyWhere', options);

  ensureApializeStructure(req);

  if (!additionalWhere || typeof additionalWhere !== 'object') {
    return req.apialize.options.where;
  }

  const where = req.apialize.options.where;

  if (mode === 'and') {
    andWhereInto(where, additionalWhere, getOp(this._model));
    return where;
  }

  // fallback: only keys not set yet; an existing condition stays.
  const keys = whereKeys(additionalWhere);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    if (!Object.prototype.hasOwnProperty.call(where, key)) {
      where[key] = additionalWhere[key];
    }
  }

  return where;
}

/**
 * Creates a scoped model based on the provided scope and arguments.
 * @param {Object} model - The Sequelize model
 * @param {string|Function} scope - The scope name or function
 * @param {Array} scopeArgs - Arguments to pass to the scope function
 * @returns {Object} The scoped model
 */
function createScopedModel(model, scope, scopeArgs) {
  if (typeof scope === 'function') {
    const args = [];
    for (let i = 0; i < scopeArgs.length; i++) {
      args.push(scopeArgs[i]);
    }
    return model.scope(scope(...args));
  }

  const hasArguments = scopeArgs.length > 0;
  if (hasArguments) {
    const methodArgs = [scope];
    for (let i = 0; i < scopeArgs.length; i++) {
      methodArgs.push(scopeArgs[i]);
    }
    return model.scope({ method: methodArgs });
  }

  return model.scope(scope);
}

/**
 * Merges include options from current options with scope includes.
 * @param {Array|Object} currentInclude - The current include options
 * @param {Array} scopeInclude - The scope include options
 * @returns {Array} The merged include options
 */
function mergeIncludeOptions(currentInclude, scopeInclude) {
  if (!currentInclude) {
    return scopeInclude;
  }

  const mergedInclude = [];

  if (Array.isArray(currentInclude)) {
    for (let i = 0; i < currentInclude.length; i++) {
      mergedInclude.push(currentInclude[i]);
    }
  } else {
    mergedInclude.push(currentInclude);
  }

  for (let i = 0; i < scopeInclude.length; i++) {
    mergedInclude.push(scopeInclude[i]);
  }

  return mergedInclude;
}

/**
 * Merges scope options that are not handled by specific merge functions.
 * @param {Object} currentOptions - The current options being built
 * @param {Object} scopeOptions - The scope options from the applied scope
 */
function mergeOtherScopeOptions(currentOptions, scopeOptions) {
  const handledKeys = ['where', 'include', 'attributes', 'order'];
  const scopeKeys = Object.keys(scopeOptions);

  for (let i = 0; i < scopeKeys.length; i++) {
    const key = scopeKeys[i];
    const isHandledKey = handledKeys.indexOf(key) !== -1;
    if (!isHandledKey) {
      currentOptions[key] = scopeOptions[key];
    }
  }
}

/**
 * Merges all scope options into current options.
 * @param {Object} currentOptions - The current options being built
 * @param {Object} scopeOptions - The scope options from the applied scope
 * @param {Object} Op - Sequelize operators
 */
function mergeScopeOptions(currentOptions, scopeOptions, Op) {
  if (scopeOptions.where) {
    // ANDed in like applyWhere's default, so a scope or applyOptions can only
    // narrow the query: it neither replaces a condition (from a query
    // parameter or earlier code) nor drops the Op.and list.
    if (!currentOptions.where) {
      currentOptions.where = {};
    }
    andWhereInto(currentOptions.where, scopeOptions.where, Op);
  }

  if (scopeOptions.include) {
    currentOptions.include = mergeIncludeOptions(currentOptions.include, scopeOptions.include);
  }

  if (scopeOptions.attributes) {
    currentOptions.attributes = scopeOptions.attributes;
  }

  if (scopeOptions.order) {
    currentOptions.order = scopeOptions.order;
  }

  mergeOtherScopeOptions(currentOptions, scopeOptions);
}

/**
 * Applies a Sequelize scope to the request's apialize options.
 * @this {RequestWithApialize}
 * @param {string|Function} scope - The scope name or function
 * @param {...*} scopeArgs - Arguments to pass to the scope function
 * @returns {Object} The scoped model
 * @throws {Error} If the model does not support scopes
 */
function applyScope(scope, ...scopeArgs) {
  const req = this._req;
  const model = this._model;

  if (!model || !model.scope) {
    throw new Error('Model does not support scopes');
  }

  const scopedModel = createScopedModel(model, scope, scopeArgs);
  const scopeOptions = scopedModel._scope || {};

  ensureApializeStructure(req);

  const currentOptions = req.apialize.options;
  mergeScopeOptions(currentOptions, scopeOptions, getOp(model));

  return scopedModel;
}

/**
 * Applies multiple where conditions to the request's apialize options, in
 * order, each as applyWhere would with the same options.
 * @this {RequestWithApialize}
 * @param {Array<Object>} whereConditions - Array of where conditions to apply
 * @param {Object} [options] - Options, as for applyWhere
 * @returns {Object} The merged where conditions
 * @throws {Error} If whereConditions is not an array
 */
function applyMultipleWhere(whereConditions, options) {
  if (!Array.isArray(whereConditions)) {
    throw new Error('whereConditions must be an array');
  }
  resolveApplyWhereMode('applyMultipleWhere', options);

  for (let i = 0; i < whereConditions.length; i++) {
    const whereCondition = whereConditions[i];
    applyWhere.call(this, whereCondition, options);
  }

  return this._req.apialize.options.where;
}

/**
 * Applies a single scope configuration to the request's apialize options.
 * @this {RequestWithApialize}
 * @param {string|Function|Object} scopeConfig - The scope configuration (string name, function, or object with name/args)
 */
function applySingleScope(scopeConfig) {
  const scopeType = typeof scopeConfig;

  if (scopeType === 'string') {
    applyScope.call(this, scopeConfig);
    return;
  }

  if (scopeType === 'function') {
    applyScope.call(this, scopeConfig);
    return;
  }

  const isObjectWithName = scopeType === 'object' && scopeConfig && scopeConfig.name;
  if (isObjectWithName) {
    const scopeArgs = scopeConfig.args || [];
    const args = [];
    for (let i = 0; i < scopeArgs.length; i++) {
      args.push(scopeArgs[i]);
    }
    applyScope.call(this, scopeConfig.name, ...args);
  }
}

/**
 * Applies multiple scopes to the request's apialize options.
 * @this {RequestWithApialize}
 * @param {Array<string|Function|Object>} scopes - Array of scope configurations
 */
function applyScopes(scopes) {
  for (let i = 0; i < scopes.length; i++) {
    const scopeConfig = scopes[i];
    applySingleScope.call(this, scopeConfig);
  }
}

/**
 * Removes specified keys from the request's where conditions.
 * @this {RequestWithApialize}
 * @param {string|Array<string>} keysToRemove - The key(s) to remove
 * @returns {Object} The remaining where conditions
 */
function removeWhere(keysToRemove) {
  const req = this._req;

  ensureApializeStructure(req);

  const keysArray = [];
  if (Array.isArray(keysToRemove)) {
    for (let i = 0; i < keysToRemove.length; i++) {
      keysArray.push(keysToRemove[i]);
    }
  } else {
    keysArray.push(keysToRemove);
  }

  const whereConditions = req.apialize.options.where;

  for (let i = 0; i < keysArray.length; i++) {
    const keyToRemove = keysArray[i];
    delete whereConditions[keyToRemove];
  }

  return whereConditions;
}

/**
 * Replaces the entire where conditions with new where conditions.
 * @this {RequestWithApialize}
 * @param {Object} newWhere - The new where conditions
 * @returns {Object} The replaced where conditions
 */
function replaceWhere(newWhere) {
  const req = this._req;

  ensureApializeStructure(req);

  req.apialize.options.where = newWhere || {};
  return req.apialize.options.where;
}

/**
 * Applies an include (or array of includes) to the request's apialize options,
 * appending to any existing includes rather than replacing them.
 * @this {RequestWithApialize}
 * @param {Object|Array<Object>} include - The include definition(s) to apply
 * @returns {Array|Object} The merged include options
 */
function applyInclude(include) {
  const req = this._req;

  ensureApializeStructure(req);

  if (!include) {
    return req.apialize.options.include;
  }

  const incomingIncludes = Array.isArray(include) ? include : [include];

  req.apialize.options.include = mergeIncludeOptions(
    req.apialize.options.include,
    incomingIncludes,
  );

  return req.apialize.options.include;
}

/**
 * Applies arbitrary Sequelize options to the request's apialize options.
 * `where` and `include` are merged with any existing values; all other keys
 * (e.g. `attributes`, `order`, `limit`, `offset`) overwrite existing values.
 * @this {RequestWithApialize}
 * @param {Object} options - The options to apply
 * @returns {Object} The merged options object
 */
function applyOptions(options) {
  const req = this._req;

  ensureApializeStructure(req);

  if (!options || typeof options !== 'object') {
    return req.apialize.options;
  }

  mergeScopeOptions(req.apialize.options, options, getOp(this._model));

  return req.apialize.options;
}

/**
 * Ensures the request has the required body structure.
 * @param {RequestWithApialize} req - The request object
 * @throws {Error} If the request is not valid or missing apialize property
 */
function ensureBodyStructure(req) {
  if (!req || !req.apialize) {
    throw new Error('Helper must be called on req.apialize object');
  }

  if (!req.apialize.values) {
    req.apialize.values = {};
  }
}

/**
 * Sets a single value in the request's apialize values.
 * @this {RequestWithApialize}
 * @param {string} key - The key to set
 * @param {*} value - The value to set
 * @returns {Object} The apialize values
 * @throws {Error} If the key is not a string
 */
function setValue(key, value) {
  const req = this._req;

  ensureBodyStructure(req);

  if (typeof key !== 'string') {
    throw new Error('Key must be a string');
  }

  req.apialize.values[key] = value;
  return req.apialize.values;
}

/**
 * Sets multiple values in the request's apialize values.
 * @this {RequestWithApialize}
 * @param {Object|Array} values - The values to set (object or array of [key, value] pairs)
 * @returns {Object} The apialize values
 * @throws {Error} If values is not an object or array of pairs
 */
function setMultipleValues(values) {
  const req = this._req;

  ensureBodyStructure(req);

  if (Array.isArray(values)) {
    for (let i = 0; i < values.length; i++) {
      const item = values[i];
      if (Array.isArray(item) && item.length === 2) {
        const [key, value] = item;
        if (typeof key !== 'string') {
          throw new Error('Key must be a string');
        }
        req.apialize.values[key] = value;
      } else {
        throw new Error('Array values must be [key, value] pairs');
      }
    }
  } else if (values && typeof values === 'object') {
    const keys = Object.keys(values);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      req.apialize.values[key] = values[key];
    }
  } else {
    throw new Error('Values must be an object or array of [key, value] pairs');
  }

  return req.apialize.values;
}

/**
 * Removes specified keys from the request's apialize values.
 * @this {RequestWithApialize}
 * @param {string|Array<string>} keysToRemove - The key(s) to remove
 * @returns {Object} The remaining apialize values
 */
function removeValue(keysToRemove) {
  const req = this._req;

  ensureBodyStructure(req);

  const keysArray = [];
  if (Array.isArray(keysToRemove)) {
    for (let i = 0; i < keysToRemove.length; i++) {
      keysArray.push(keysToRemove[i]);
    }
  } else {
    keysArray.push(keysToRemove);
  }

  for (let i = 0; i < keysArray.length; i++) {
    const keyToRemove = keysArray[i];
    delete req.apialize.values[keyToRemove];
  }

  return req.apialize.values;
}

/**
 * Replaces the entire body values with new body values.
 * @this {RequestWithApialize}
 * @param {Object} newBody - The new body values
 * @returns {Object} The replaced body values
 * @throws {Error} If the request is not valid or missing apialize property
 */
function replaceBody(newBody) {
  const req = this._req;

  if (!req || !req.apialize) {
    throw new Error('Helper must be called on req.apialize object');
  }

  req.apialize.values = newBody || {};
  return req.apialize.values;
}

/**
 * Cancels the current operation with a custom status code and response.
 * @this {RequestWithApialize}
 * @param {number} [statusCode=400] - The HTTP status code to return
 * @param {*} [customResponse] - Custom response to return
 * @returns {Object} The cancellation response
 * @throws {Error} If called outside of context object
 */
function cancelOperation(statusCode, customResponse) {
  const ctx = this._ctx;
  if (!ctx) {
    throw new Error('cancelOperation must be called on context object');
  }

  statusCode = statusCode ?? 400;

  ctx._cancelled = true;
  ctx._cancelStatusCode = statusCode;

  if (customResponse !== undefined && customResponse !== null) {
    ctx._cancelResponse = customResponse;
  } else {
    ctx._cancelResponse = {
      success: false,
      message: 'Operation cancelled',
    };
  }

  ctx._cancelResponse._apializeCancelled = true;
  ctx._cancelResponse._cancelStatusCode = statusCode;

  return ctx._cancelResponse;
}

/**
 * Deprecated context helper name -> the camelCase helper that replaces it.
 * @type {Object} Deprecated helper name -> canonical helper name
 */
const DEPRECATED_HELPER_NAMES = {
  apply_where: 'applyWhere',
  apply_multiple_where: 'applyMultipleWhere',
  remove_where: 'removeWhere',
  replace_where: 'replaceWhere',
  apply_include: 'applyInclude',
  apply_options: 'applyOptions',
  apply_scope: 'applyScope',
  apply_scopes: 'applyScopes',
  set_value: 'setValue',
  set_multiple_values: 'setMultipleValues',
  remove_value: 'removeValue',
  replace_body: 'replaceBody',
  cancel_operation: 'cancelOperation',
};

/**
 * Wraps a helper in its deprecated name: calling it reports the deprecation once
 * and otherwise behaves exactly like its camelCase twin.
 * @param {String} legacy - The deprecated name to attach
 * @param {String} canonical - The name that replaces it
 * @param {Function} implementation - The already-bound camelCase helper
 * @returns {Function} The deprecated helper
 */
function defineDeprecatedHelper(legacy, canonical, implementation) {
  return function deprecatedHelper(...args) {
    warnOnce(
      `helper:${legacy}`,
      `[Apialize] The '${legacy}' context helper is deprecated, use ` +
        `'${canonical}' instead. Snake_case helper names will stop being ` +
        'attached in a future release.',
    );
    return implementation(...args);
  };
}

/**
 * Creates all helper functions bound to a request/model/context.
 * @param {RequestWithApialize} req - The request object
 * @param {Object} model - The Sequelize model
 * @param {Object} ctx - The context object
 * @returns {Object} Object containing all bound helper functions
 */
function createHelpers(req, model, ctx) {
  const context = {
    _req: req,
    _model: model,
    _ctx: ctx,
  };

  const helpers = {
    applyWhere: applyWhere.bind(context),
    applyMultipleWhere: applyMultipleWhere.bind(context),
    removeWhere: removeWhere.bind(context),
    replaceWhere: replaceWhere.bind(context),
    applyInclude: applyInclude.bind(context),
    applyOptions: applyOptions.bind(context),
    setValue: setValue.bind(context),
    setMultipleValues: setMultipleValues.bind(context),
    removeValue: removeValue.bind(context),
    replaceBody: replaceBody.bind(context),
    cancelOperation: cancelOperation.bind(context),
  };

  if (model) {
    helpers.applyScope = applyScope.bind(context);
    helpers.applyScopes = applyScopes.bind(context);

    if (model.sequelize && model.sequelize.models) {
      helpers.models = model.sequelize.models;
    }
  }

  // The deprecated snake_case helper names are still attached; calling one
  // reports the deprecation once.
  for (const [legacy, canonical] of Object.entries(DEPRECATED_HELPER_NAMES)) {
    const implementation = helpers[canonical];
    if (!implementation) {
      continue; // applyScope/applyScopes are only attached for a model
    }
    helpers[legacy] = defineDeprecatedHelper(legacy, canonical, implementation);
  }

  return helpers;
}

module.exports = {
  getOp,
  whereKeys,
  applyWhere,
  applyScope,
  applyMultipleWhere,
  applyScopes,
  removeWhere,
  replaceWhere,
  applyInclude,
  applyOptions,
  setValue,
  setMultipleValues,
  removeValue,
  replaceBody,
  cancelOperation,
  // Deprecated alias of `cancelOperation`.
  cancel_operation: cancelOperation,
  createHelpers,
  DEPRECATED_HELPER_NAMES,
};
