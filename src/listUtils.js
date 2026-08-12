const FLATTENING_AUTO_CREATED = Symbol('apializeFlatteningAutoCreated');

function getModelAttributes(model) {
  if (!model || !model.rawAttributes) {
    return {};
  }
  return model.rawAttributes;
}

function validateColumnExists(model, columnName) {
  const attributes = getModelAttributes(model);
  return Object.prototype.hasOwnProperty.call(attributes, columnName);
}

function isValidDottedPath(dottedPath) {
  if (!dottedPath || typeof dottedPath !== 'string') {
    return false;
  }
  if (!dottedPath.includes('.')) {
    return false;
  }
  return true;
}

function isValidIncludesArray(includes) {
  if (!Array.isArray(includes) || includes.length === 0) {
    return false;
  }
  return true;
}

function findIncludeByAlias(includes, alias) {
  if (!Array.isArray(includes)) {
    return null;
  }

  for (let i = 0; i < includes.length; i++) {
    const include = includes[i];
    if (include && include.as === alias) {
      return include;
    }
  }
  return null;
}

function resolveIncludedAttribute(rootModel, includes, dottedPath) {
  if (!isValidDottedPath(dottedPath)) {
    return null;
  }
  if (!isValidIncludesArray(includes)) {
    return null;
  }

  const parts = dottedPath.split('.');
  const attrName = parts.pop();
  let currIncludes = includes;
  let currModel = rootModel;
  const aliasChain = [];
  const includeChain = [];

  for (let i = 0; i < parts.length; i++) {
    const alias = parts[i];
    const match = findIncludeByAlias(currIncludes, alias);
    if (!match || !match.model) {
      return null;
    }
    aliasChain.push(alias);
    currModel = match.model;
    currIncludes = match.include || [];
    includeChain.push({ model: match.model, as: alias });
  }

  const attrs = getModelAttributes(currModel);
  if (!Object.prototype.hasOwnProperty.call(attrs, attrName)) {
    return null;
  }

  return {
    foundModel: currModel,
    attribute: attrs[attrName],
    aliasPath: `${aliasChain.join('.')}.${attrName}`,
    aliasChain,
    includeChain,
  };
}

function isValidIntegerValue(value) {
  return !isNaN(parseInt(value, 10));
}

function isValidFloatValue(value) {
  return !isNaN(parseFloat(value));
}

function isValidBooleanValue(value) {
  const validBooleans = ['true', 'false', '1', '0', 'yes', 'no'];
  const stringValue = String(value).toLowerCase();
  return validBooleans.includes(stringValue);
}

function isValidDateValue(value) {
  return !isNaN(Date.parse(value));
}

function validateDataTypeByName(typeName, value) {
  if (typeName === 'integer' || typeName === 'bigint') {
    return isValidIntegerValue(value);
  }
  if (
    typeName === 'float' ||
    typeName === 'real' ||
    typeName === 'double' ||
    typeName === 'decimal'
  ) {
    return isValidFloatValue(value);
  }
  if (typeName === 'boolean') {
    return isValidBooleanValue(value);
  }
  if (typeName === 'date' || typeName === 'dateonly') {
    return isValidDateValue(value);
  }
  if (
    typeName === 'string' ||
    typeName === 'text' ||
    typeName === 'char' ||
    typeName === 'varchar'
  ) {
    return true;
  }
  return true;
}

function validateDataType(model, columnName, value) {
  const attributes = getModelAttributes(model);
  const attribute = attributes[columnName];

  if (!attribute || !attribute.type) {
    return true;
  }

  const dataType = attribute.type;
  const typeName = dataType.constructor.name.toLowerCase();

  try {
    return validateDataTypeByName(typeName, value);
  } catch (_error) {
    return true;
  }
}

function convertResultRowsToPlainObjects(resultRows) {
  if (!Array.isArray(resultRows)) {
    return resultRows;
  }

  const rows = [];
  for (let i = 0; i < resultRows.length; i++) {
    const r = resultRows[i];
    if (r && typeof r.get === 'function') {
      rows.push(r.get({ plain: true }));
    } else {
      rows.push(r);
    }
  }
  return rows;
}

function createDefaultNormalizeFunction() {
  return function (x) {
    return x;
  };
}

async function buildResponse(
  result,
  page,
  pageSize,
  appliedFilters,
  metaShowFilters,
  metaShowOrdering,
  allowFiltering,
  req,
  idMapping,
  normalizeRows,
  flattening,
  aliases
) {
  const rows = convertResultRowsToPlainObjects(result.rows);
  const normFn = normalizeRows || createDefaultNormalizeFunction();
  let normalizedRows = await normFn(rows, idMapping);

  // Apply flattening if configured
  if (flattening) {
    normalizedRows = flattenResponseData(normalizedRows, flattening);
  }

  // Apply field aliases if configured (transform internal to external names)
  if (aliases) {
    const { mapArrayFieldsToExternal } = require('./fieldAliasUtils');
    normalizedRows = mapArrayFieldsToExternal(normalizedRows, aliases);
  }

  const totalPages = Math.max(1, Math.ceil(result.count / pageSize));

  function cleanFieldName(field) {
    const isWrappedField =
      typeof field === 'string' && field.startsWith('$') && field.endsWith('$');
    return isWrappedField ? field.slice(1, -1) : field;
  }

  function findLastStringIndex(orderArray) {
    for (let j = orderArray.length - 2; j >= 0; j--) {
      if (typeof orderArray[j] === 'string') {
        return j;
      }
    }
    return -1;
  }

  function extractAliasesFromOrderArray(orderArray, attrIndex) {
    const aliases = [];
    for (let k = 0; k < attrIndex; k++) {
      const segment = orderArray[k];
      const hasAlias = segment && typeof segment === 'object' && segment.as;
      if (hasAlias) {
        aliases.push(segment.as);
      }
    }
    return aliases;
  }

  function processOrderArrayEntry(orderEntry) {
    if (Array.isArray(orderEntry)) {
      const direction = (orderEntry[orderEntry.length - 1] || 'ASC')
        .toString()
        .toUpperCase();
      const attrIndex = findLastStringIndex(orderEntry);

      if (attrIndex === 0) {
        const field = cleanFieldName(orderEntry[0]);
        return [field, direction];
      }

      if (attrIndex > 0) {
        const attr = orderEntry[attrIndex];
        const aliases = extractAliasesFromOrderArray(orderEntry, attrIndex);
        const field = aliases.length ? `${aliases.join('.')}.${attr}` : attr;
        return [field, direction];
      }

      return orderEntry;
    }

    if (typeof orderEntry === 'string') {
      return [orderEntry, 'ASC'];
    }

    return orderEntry;
  }

  function buildOrderOutput(req) {
    const hasOrder = Array.isArray(req.apialize.options.order);
    if (!hasOrder) {
      return [];
    }

    const orderOut = [];
    for (let i = 0; i < req.apialize.options.order.length; i++) {
      const orderEntry = req.apialize.options.order[i];
      const processedEntry = processOrderArrayEntry(orderEntry);
      orderOut.push(processedEntry);
    }
    return orderOut;
  }

  function buildMetaObject(
    page,
    pageSize,
    totalPages,
    count,
    metaShowOrdering,
    metaShowFilters,
    orderOut,
    appliedFilters,
    allowFiltering
  ) {
    const meta = {
      paging: {
        page: page,
        size: pageSize,
        total_pages: totalPages,
        count: count,
      },
    };

    if (metaShowOrdering && orderOut) {
      // Convert from [[field, direction], ...] to [{order_by, direction}, ...]
      meta.ordering = orderOut.map((entry) => ({
        order_by: entry[0],
        direction: entry[1],
      }));
    }

    if (metaShowFilters) {
      meta.filtering = allowFiltering ? appliedFilters : {};
    }

    return meta;
  }

  const orderOut = metaShowOrdering ? buildOrderOutput(req) : undefined;
  const meta = buildMetaObject(
    page,
    pageSize,
    totalPages,
    result.count,
    metaShowOrdering,
    metaShowFilters,
    orderOut,
    appliedFilters,
    allowFiltering
  );

  return {
    success: true,
    meta: meta,
    data: normalizedRows,
  };
}

function normalizeFlatteningConfig(flattening) {
  if (!flattening) {
    return [];
  }

  // If it's already an array, return as-is
  if (Array.isArray(flattening)) {
    return flattening;
  }

  // If it's a single object, wrap it in an array
  return [flattening];
}

function validateSingleFlatteningConfig(flatteningConfig, model, includes) {
  if (!flatteningConfig.model || !flatteningConfig.as) {
    return {
      isValid: false,
      error: 'Flattening config must specify model and as',
    };
  }

  // Check if the specified alias exists in includes
  const includeFound = findIncludeByAlias(includes, flatteningConfig.as);
  if (!includeFound) {
    // Check if there's a conflicting user-supplied include with the same model
    // but different alias. Skip entries we auto-created earlier in this same
    // pass — the user is allowed to flatten the same model under multiple aliases.
    const hasConflictingInclude = includes.some(
      (inc) =>
        !inc[FLATTENING_AUTO_CREATED] &&
        inc.model === flatteningConfig.model &&
        inc.as !== flatteningConfig.as
    );

    if (hasConflictingInclude) {
      return {
        isValid: false,
        error: `Flattening alias '${flatteningConfig.as}' not found in includes, but model is included with a different alias`,
      };
    }

    // Auto-create include from flattening config
    // Start with model and as (required fields)
    const autoInclude = {
      model: flatteningConfig.model,
      as: flatteningConfig.as,
    };

    // Add all standard Sequelize include options if present in flattening config
    // Note: 'attributes' from flattening is for flattening config only, not Sequelize include
    const includeOptions = [
      'association',
      'where',
      'or',
      'on',
      'required',
      'right',
      'separate',
      'limit',
      'through',
      'include',
      'duplicating',
      'paranoid',
      'subQuery',
      'order',
      'having',
      'group',
    ];

    for (let i = 0; i < includeOptions.length; i++) {
      const option = includeOptions[i];
      if (Object.hasOwn(flatteningConfig, option)) {
        autoInclude[option] = flatteningConfig[option];
      }
    }

    // Set required to true by default if not explicitly specified
    if (!Object.hasOwn(autoInclude, 'required')) {
      autoInclude.required = true;
    }

    autoInclude[FLATTENING_AUTO_CREATED] = true;

    includes.push(autoInclude);
    return { isValid: true, includeFound: autoInclude, autoCreated: true };
  }

  // Validate that the model matches
  if (includeFound.model !== flatteningConfig.model) {
    return {
      isValid: false,
      error: `Flattening model does not match included model for alias '${flatteningConfig.as}'`,
    };
  }

  return { isValid: true, includeFound };
}

function validateFlatteningConfig(flattening, model, includes) {
  if (!flattening) {
    return { isValid: true };
  }

  const flatteningConfigs = normalizeFlatteningConfig(flattening);
  let anyAutoCreated = false;

  for (let i = 0; i < flatteningConfigs.length; i++) {
    const config = flatteningConfigs[i];
    const validation = validateSingleFlatteningConfig(config, model, includes);

    if (!validation.isValid) {
      return validation;
    }

    if (validation.autoCreated) {
      anyAutoCreated = true;
    }
  }

  return { isValid: true, autoCreated: anyAutoCreated };
}

function buildFlatteningAttributeMap(flattening) {
  if (!flattening || !flattening.attributes) {
    return {};
  }

  const attributeMap = {};
  for (let i = 0; i < flattening.attributes.length; i++) {
    const attr = flattening.attributes[i];
    if (typeof attr === 'string') {
      // Simple string attribute
      attributeMap[attr] = attr;
    } else if (Array.isArray(attr) && attr.length === 2) {
      // Array format: [sourceAttribute, targetAlias]
      attributeMap[attr[0]] = attr[1];
    }
  }
  return attributeMap;
}

function isFlattenedField(field, flattening) {
  if (!flattening || !field) {
    return false;
  }

  const flatteningConfigs = normalizeFlatteningConfig(flattening);

  for (let i = 0; i < flatteningConfigs.length; i++) {
    const config = flatteningConfigs[i];
    const attributeMap = buildFlatteningAttributeMap(config);

    // Check if field matches any target alias (renamed field)
    // Only check values, not keys, to avoid collision with main model fields
    const isTargetAlias = Object.values(attributeMap).includes(field);

    if (isTargetAlias) {
      return true;
    }
  }

  return false;
}

function mapFlattenedFieldToIncludePath(field, flattening) {
  if (!flattening || !field) {
    return null;
  }

  const flatteningConfigs = normalizeFlatteningConfig(flattening);

  for (let i = 0; i < flatteningConfigs.length; i++) {
    const config = flatteningConfigs[i];
    const attributeMap = buildFlatteningAttributeMap(config);

    // If field is a target alias, find the source attribute
    for (const [sourceAttr, targetAlias] of Object.entries(attributeMap)) {
      if (targetAlias === field) {
        return `${config.as}.${sourceAttr}`;
      }
    }

    // If field is a source attribute
    if (attributeMap[field]) {
      return `${config.as}.${field}`;
    }
  }

  return null;
}

function getIncludedDataForFlattening(rowData, alias) {
  if (!rowData[alias]) {
    return null;
  }

  let includedData = rowData[alias];

  const isArrayData = Array.isArray(includedData);
  if (isArrayData) {
    const hasItems = includedData.length > 0;
    includedData = hasItems ? includedData[0] : null;
  }

  return includedData;
}

function applyAttributeMapping(flattenedRow, includedData, attributeMap) {
  const attributeEntries = Object.entries(attributeMap);

  for (let i = 0; i < attributeEntries.length; i++) {
    const [sourceAttr, targetField] = attributeEntries[i];
    const hasSourceAttribute = Object.hasOwn(includedData, sourceAttr);

    if (hasSourceAttribute) {
      flattenedRow[targetField] = includedData[sourceAttr];
    }
  }
}

function flattenSingleRow(row, attributeMap, alias) {
  if (!row || typeof row !== 'object') {
    return row;
  }

  const flattenedRow = {};
  const rowKeys = Object.keys(row);

  for (let i = 0; i < rowKeys.length; i++) {
    const key = rowKeys[i];
    flattenedRow[key] = row[key];
  }

  const includedData = getIncludedDataForFlattening(row, alias);

  if (includedData && typeof includedData === 'object') {
    applyAttributeMapping(flattenedRow, includedData, attributeMap);
  }

  delete flattenedRow[alias];
  return flattenedRow;
}

function flattenResponseData(rows, flattening) {
  if (!flattening || !Array.isArray(rows)) {
    return rows;
  }

  const flatteningConfigs = normalizeFlatteningConfig(flattening);

  let processedRows = rows;

  // Apply each flattening config sequentially
  for (let i = 0; i < flatteningConfigs.length; i++) {
    const config = flatteningConfigs[i];
    const attributeMap = buildFlatteningAttributeMap(config);
    const alias = config.as;

    const flattenedRows = [];
    for (let j = 0; j < processedRows.length; j++) {
      const row = processedRows[j];
      const flattenedRow = flattenSingleRow(row, attributeMap, alias);
      flattenedRows.push(flattenedRow);
    }

    processedRows = flattenedRows;
  }

  return processedRows;
}

module.exports = {
  getModelAttributes,
  validateColumnExists,
  resolveIncludedAttribute,
  validateDataType,
  buildResponse,
  validateFlatteningConfig,
  normalizeFlatteningConfig,
  buildFlatteningAttributeMap,
  isFlattenedField,
  mapFlattenedFieldToIncludePath,
  flattenResponseData,
};
