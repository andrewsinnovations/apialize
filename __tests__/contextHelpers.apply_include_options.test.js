const { createHelpers } = require('../src/contextHelpers');

describe('apply_include helper', () => {
  function makeReq() {
    return { apialize: {} };
  }

  test('creates the include array when none exists', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    const result = helpers.apply_include({ model: 'Album', as: 'albums' });

    expect(result).toEqual([{ model: 'Album', as: 'albums' }]);
    expect(req.apialize.options.include).toEqual([
      { model: 'Album', as: 'albums' },
    ]);
  });

  test('appends to existing includes instead of replacing them', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_include({ model: 'Album', as: 'albums' });
    helpers.apply_include({ model: 'Song', as: 'songs' });

    expect(req.apialize.options.include).toEqual([
      { model: 'Album', as: 'albums' },
      { model: 'Song', as: 'songs' },
    ]);
  });

  test('accepts an array of includes', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_include([
      { model: 'A', as: 'a' },
      { model: 'B', as: 'b' },
    ]);

    expect(req.apialize.options.include).toEqual([
      { model: 'A', as: 'a' },
      { model: 'B', as: 'b' },
    ]);
  });

  test('camelCase alias is also available', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.applyInclude({ model: 'Album', as: 'albums' });

    expect(req.apialize.options.include).toEqual([
      { model: 'Album', as: 'albums' },
    ]);
  });

  test('a falsy include is a no-op', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_include({ model: 'Album', as: 'albums' });
    helpers.apply_include(null);

    expect(req.apialize.options.include).toEqual([
      { model: 'Album', as: 'albums' },
    ]);
  });
});

describe('apply_options helper', () => {
  function makeReq() {
    return { apialize: {} };
  }

  test('merges where conditions with existing ones', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_where({ tenant_id: 1 });
    helpers.apply_options({ where: { status: 'active' } });

    expect(req.apialize.options.where).toEqual({
      tenant_id: 1,
      status: 'active',
    });
  });

  test('merges includes with existing ones', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_include({ model: 'A', as: 'a' });
    helpers.apply_options({ include: [{ model: 'B', as: 'b' }] });

    expect(req.apialize.options.include).toEqual([
      { model: 'A', as: 'a' },
      { model: 'B', as: 'b' },
    ]);
  });

  test('overwrites non-merged keys like limit, offset, order, attributes', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_options({ limit: 10, offset: 20 });
    helpers.apply_options({
      limit: 5,
      order: [['name', 'ASC']],
      attributes: ['id', 'name'],
    });

    expect(req.apialize.options.limit).toBe(5);
    expect(req.apialize.options.offset).toBe(20);
    expect(req.apialize.options.order).toEqual([['name', 'ASC']]);
    expect(req.apialize.options.attributes).toEqual(['id', 'name']);
  });

  test('applies a mix of keys in a single call', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_options({
      where: { tenant_id: 1 },
      include: [{ model: 'A', as: 'a' }],
      limit: 25,
    });

    expect(req.apialize.options.where).toEqual({ tenant_id: 1 });
    expect(req.apialize.options.include).toEqual([{ model: 'A', as: 'a' }]);
    expect(req.apialize.options.limit).toBe(25);
  });

  test('a falsy/non-object argument is a no-op', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.apply_where({ tenant_id: 1 });
    helpers.apply_options(null);

    expect(req.apialize.options.where).toEqual({ tenant_id: 1 });
  });

  test('camelCase alias is also available', () => {
    const req = makeReq();
    const helpers = createHelpers(req);

    helpers.applyOptions({ limit: 7 });

    expect(req.apialize.options.limit).toBe(7);
  });
});
