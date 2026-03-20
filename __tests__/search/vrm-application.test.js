/**
 * VRM Application Integration Test - Search Operations
 */

const express = require('express');
const request = require('supertest');
const bodyParser = require('body-parser');
const { list, single, create, patch, destroy, search } = require('../../src');
const { createVrmDatabase } = require('../fixtures/vrm-database');

let sessions = new Map();
function generateToken() {
  return `tok_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}
function hashPassword(password) {
  return `hashed_${password}`;
}
function verifyPassword(password, hash) {
  return hash === `hashed_${password}`;
}

describe('VRM Multi-Tenant Application', () => {
  let db, app;

  beforeEach(async () => {
    sessions = new Map();
    db = await createVrmDatabase({ loadData: false });
    app = buildApplication(db);
  });
  afterEach(async () => {
    if (db && db.sequelize) {
      await db.sequelize.close();
    }
  });

  function buildApplication(db) {
    const { models } = db;
    const {
      Organization,
      User,
      Customer,
      Vehicle,
      CustomerVehicle,
      ServiceRecord,
      Part,
    } = models;
    const app = express();
    app.use(bodyParser.json());

    app.post('/auth/login', async (req, res) => {
      try {
        const { username, password } = req.body;
        if (!username || !password) {
          return res
            .status(400)
            .json({
              success: false,
              error: 'Username and password are required',
            });
        }
        const user = await User.findOne({
          where: { username },
          include: [{ model: Organization, as: 'organization' }],
        });
        if (!user) {
          return res
            .status(401)
            .json({ success: false, error: 'Invalid credentials' });
        }
        if (!verifyPassword(password, user.password)) {
          return res
            .status(401)
            .json({ success: false, error: 'Invalid credentials' });
        }
        if (!user.isActive) {
          return res
            .status(403)
            .json({ success: false, error: 'Account is disabled' });
        }
        const token = generateToken();
        sessions.set(token, {
          userId: user.id,
          username: user.username,
          organizationId: user.organizationId,
          organizationName: user.organization?.name,
        });
        await user.update({ lastLogin: new Date() });
        res.json({
          success: true,
          token,
          user: {
            id: user.id,
            username: user.username,
            email: user.email,
            organization: {
              id: user.organization?.id,
              name: user.organization?.name,
              slug: user.organization?.slug,
            },
          },
        });
      } catch (error) {
        res
          .status(500)
          .json({ success: false, error: 'Internal server error' });
      }
    });

    function extractTokenFromReq(req) {
      const authHeader = req.headers.authorization;
      if (!authHeader) return null;
      const match = authHeader.match(/^Bearer (.+)$/i);
      return match ? match[1] : null;
    }
    const requireAuthMw = (req, res, next) => {
      const token = extractTokenFromReq(req);
      if (!token) {
        return res
          .status(401)
          .json({ success: false, error: 'Authorization token required' });
      }
      const session = sessions.get(token);
      if (!session) {
        return res
          .status(401)
          .json({ success: false, error: 'Invalid or expired token' });
      }
      req.session = session;
      next();
    };
    const scopeToOrgMw = (req, res, next) => {
      const { organizationId } = req.session;
      req.apialize.apply_where({ organizationId });
      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          organizationId,
        };
      }
      next();
    };
    const authAndScope = [requireAuthMw, scopeToOrgMw];
    const customerOptions = {
      middleware: authAndScope,
      id_mapping: 'externalId',
    };
    app.use('/api/customers', list(Customer, customerOptions));
    app.use('/api/customers', search(Customer, customerOptions));
    app.use('/api/customers', create(Customer, customerOptions));
    app.use('/api/customers', single(Customer, customerOptions));
    app.use('/api/customers', patch(Customer, customerOptions));
    app.use('/api/customers', destroy(Customer, customerOptions));

    const serviceRecordScopeMw = async (req, res, next) => {
      const { organizationId } = req.session;
      const customers = await Customer.findAll({
        where: { organizationId },
        attributes: ['id'],
      });
      const customerIds = customers.map((c) => c.id);
      if (customerIds.length > 0) {
        req.apialize.apply_where({ customerId: customerIds });
      } else {
        req.apialize.apply_where({ customerId: -1 });
      }
      next();
    };
    const serviceRecordOptions = {
      middleware: [requireAuthMw, serviceRecordScopeMw],
      id_mapping: 'externalId',
    };
    const serviceRecordModelOptions = {
      include: [
        { model: Vehicle, as: 'vehicle' },
        { model: Customer, as: 'customer' },
      ],
    };
    app.use(
      '/api/service-records',
      list(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );
    app.use(
      '/api/service-records',
      search(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );
    app.use(
      '/api/service-records',
      create(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );

    const partsOptions = {
      middleware: [requireAuthMw],
      id_mapping: 'externalId',
    };
    app.use('/api/parts', list(Part, partsOptions));
    app.use('/api/parts', search(Part, partsOptions));
    app.use('/api/parts', create(Part, partsOptions));

    app.use((err, req, res, next) => {
      res
        .status(500)
        .json({
          success: false,
          error: err.message || 'Internal server error',
        });
    });
    return app;
  }

  function extractToken(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer (.+)$/i);
    return match ? match[1] : null;
  }
  const requireAuth = (req, res, next) => {
    const token = extractToken(req);
    if (!token) {
      return res
        .status(401)
        .json({ success: false, error: 'Authorization token required' });
    }
    const session = sessions.get(token);
    if (!session) {
      return res
        .status(401)
        .json({ success: false, error: 'Invalid or expired token' });
    }
    req.session = session;
    next();
  };
  const scopeToOrganization = (req, res, next) => {
    const { organizationId } = req.session;
    req.apialize.apply_where({ organizationId });
    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      req.apialize.values = { ...(req.apialize.values || {}), organizationId };
    }
    next();
  };

  async function createOrganization(name, slug) {
    return db.models.Organization.create({
      name,
      slug,
      email: `${slug}@example.com`,
      isActive: true,
    });
  }
  async function createUser(organizationId, username, password, email) {
    return db.models.User.create({
      organizationId,
      username,
      password: hashPassword(password),
      email,
      isActive: true,
    });
  }
  async function login(username, password) {
    return request(app).post('/auth/login').send({ username, password });
  }
  function authHeader(token) {
    return { Authorization: `Bearer ${token}` };
  }

  describe('Parts Inventory (Global/Shared)', () => {
    let token1;

    beforeEach(async () => {
      const org1 = await createOrganization('Shop 1', 'shop-1');
      await createUser(org1.id, 'user1', 'pass1', 'user1@shop1.com');
      const login1 = await login('user1', 'pass1');
      token1 = login1.body.token;
    });

    test('search parts by category', async () => {
      await db.models.Part.bulkCreate([
        {
          partNumber: 'BRK-001',
          name: 'Brake Pads',
          category: 'brakes',
          unitPrice: 89.99,
        },
        {
          partNumber: 'BRK-002',
          name: 'Brake Rotors',
          category: 'brakes',
          unitPrice: 125.0,
        },
        {
          partNumber: 'ENG-001',
          name: 'Spark Plugs',
          category: 'engine',
          unitPrice: 52.0,
        },
      ]);

      const res = await request(app)
        .post('/api/parts/search')
        .set(authHeader(token1))
        .send({ filtering: { category: 'brakes' } });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(2);
      expect(res.body.data.every((p) => p.category === 'brakes')).toBe(true);
    });
  });

  describe('Search Functionality', () => {
    let org, token;

    beforeEach(async () => {
      org = await createOrganization('Search Test Org', 'search-test');
      await createUser(org.id, 'searcher', 'find123', 'search@test.com');
      const loginRes = await login('searcher', 'find123');
      token = loginRes.body.token;

      await db.models.Customer.bulkCreate([
        {
          organizationId: org.id,
          firstName: 'John',
          lastName: 'Smith',
          email: 'john.smith@email.com',
          membershipTier: 'gold',
        },
        {
          organizationId: org.id,
          firstName: 'Jane',
          lastName: 'Doe',
          email: 'jane.doe@email.com',
          membershipTier: 'platinum',
        },
        {
          organizationId: org.id,
          firstName: 'Bob',
          lastName: 'Johnson',
          email: 'bob.johnson@email.com',
          membershipTier: 'bronze',
        },
      ]);
    });

    test('search customers by name', async () => {
      const res = await request(app)
        .post('/api/customers/search')
        .set(authHeader(token))
        .send({ filtering: { firstName: { icontains: 'jo' } } });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(1);
      expect(res.body.data[0].firstName).toBe('John');
    });

    test('search customers by membership tier', async () => {
      const res = await request(app)
        .post('/api/customers/search')
        .set(authHeader(token))
        .send({ filtering: { membershipTier: { in: ['gold', 'platinum'] } } });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(2);
    });

    test('search with multiple filters', async () => {
      const res = await request(app)
        .post('/api/customers/search')
        .set(authHeader(token))
        .send({
          filtering: {
            lastName: { icontains: 'son' },
            membershipTier: 'bronze',
          },
        });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(1);
      expect(res.body.data[0].lastName).toBe('Johnson');
    });

    test('search respects organization scope', async () => {
      await db.models.Organization.create({
        name: 'Dummy',
        slug: 'dummy',
        email: 'dummy@test.com',
        isActive: true,
      });
      const res = await request(app)
        .post('/api/customers/search')
        .set(authHeader(token))
        .send({ filtering: { lastName: 'Smith' } });
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(1);
      expect(res.body.data[0].firstName).toBe('John');
    });
  });

  describe('List Operation Advanced Features', () => {
    let org, token;

    beforeEach(async () => {
      org = await createOrganization('Advanced Test Org', 'advanced-test');
      await createUser(org.id, 'advanceduser', 'adv123', 'adv@test.com');
      const loginRes = await login('advanceduser', 'adv123');
      token = loginRes.body.token;
    });

    describe('multiple ordering fields', () => {
      test('supports array of ordering objects', async () => {
        await db.models.Customer.bulkCreate([
          {
            organizationId: org.id,
            firstName: 'Alice',
            lastName: 'Smith',
            email: 'alice.smith@test.com',
            membershipTier: 'gold',
          },
          {
            organizationId: org.id,
            firstName: 'Bob',
            lastName: 'Smith',
            email: 'bob.smith@test.com',
            membershipTier: 'bronze',
          },
          {
            organizationId: org.id,
            firstName: 'Alice',
            lastName: 'Jones',
            email: 'alice.jones@test.com',
            membershipTier: 'platinum',
          },
        ]);

        const testApp = express();
        testApp.use(bodyParser.json());
        const authAndScope = [requireAuth, scopeToOrganization];
        testApp.use(
          '/test-customers',
          search(db.models.Customer, {
            middleware: authAndScope,
            meta_show_ordering: true,
          })
        );

        const res = await request(testApp)
          .post('/test-customers/search')
          .set(authHeader(token))
          .send({
            ordering: [
              { order_by: 'lastName', direction: 'ASC' },
              { order_by: 'firstName', direction: 'ASC' },
            ],
          });

        expect(res.status).toBe(200);
        expect(res.body.data.length).toBe(3);
        expect(res.body.data[0].lastName).toBe('Jones');
        expect(res.body.data[1].lastName).toBe('Smith');
        expect(res.body.data[1].firstName).toBe('Alice');
        expect(res.body.data[2].lastName).toBe('Smith');
        expect(res.body.data[2].firstName).toBe('Bob');
        expect(res.body.meta.ordering).toEqual([
          { order_by: 'lastName', direction: 'ASC' },
          { order_by: 'firstName', direction: 'ASC' },
        ]);
      });
    });

    describe('advanced filtering with search (gt, gte, lt, lte)', () => {
      beforeEach(async () => {
        const customer = await db.models.Customer.create({
          organizationId: org.id,
          firstName: 'Test',
          lastName: 'Customer',
          email: 'test@customer.com',
        });
        const vehicle = await db.models.Vehicle.create({
          vin: 'VIN12345678901234',
          make: 'Toyota',
          model: 'Camry',
          year: 2020,
        });
        await db.models.CustomerVehicle.create({
          customerId: customer.id,
          vehicleId: vehicle.id,
          relationship: 'owner',
          startDate: '2020-01-01',
        });
        await db.models.ServiceRecord.bulkCreate([
          {
            vehicleId: vehicle.id,
            customerId: customer.id,
            serviceType: 'maintenance',
            description: 'Oil change',
            serviceDate: '2025-01-01',
            totalCost: 50.0,
            status: 'completed',
          },
          {
            vehicleId: vehicle.id,
            customerId: customer.id,
            serviceType: 'repair',
            description: 'Brake replacement',
            serviceDate: '2025-02-01',
            totalCost: 200.0,
            status: 'completed',
          },
          {
            vehicleId: vehicle.id,
            customerId: customer.id,
            serviceType: 'inspection',
            description: 'Annual inspection',
            serviceDate: '2025-03-01',
            totalCost: 100.0,
            status: 'completed',
          },
          {
            vehicleId: vehicle.id,
            customerId: customer.id,
            serviceType: 'repair',
            description: 'Transmission work',
            serviceDate: '2025-04-01',
            totalCost: 500.0,
            status: 'completed',
          },
        ]);
      });

      test('gt - greater than operator', async () => {
        const res = await request(app)
          .post('/api/service-records/search')
          .set(authHeader(token))
          .send({ filtering: { totalCost: { gt: 100 } } });
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(2);
        expect(res.body.data.every((s) => s.totalCost > 100)).toBe(true);
      });

      test('gte - greater than or equal operator', async () => {
        const res = await request(app)
          .post('/api/service-records/search')
          .set(authHeader(token))
          .send({ filtering: { totalCost: { gte: 100 } } });
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(3);
        expect(res.body.data.every((s) => s.totalCost >= 100)).toBe(true);
      });

      test('lt - less than operator', async () => {
        const res = await request(app)
          .post('/api/service-records/search')
          .set(authHeader(token))
          .send({ filtering: { totalCost: { lt: 100 } } });
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(1);
        expect(res.body.data[0].totalCost).toBe(50);
      });

      test('lte - less than or equal operator', async () => {
        const res = await request(app)
          .post('/api/service-records/search')
          .set(authHeader(token))
          .send({ filtering: { totalCost: { lte: 100 } } });
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(2);
        expect(res.body.data.every((s) => s.totalCost <= 100)).toBe(true);
      });

      test('combined operators - cost range', async () => {
        const res = await request(app)
          .post('/api/service-records/search')
          .set(authHeader(token))
          .send({ filtering: { totalCost: { gte: 100, lte: 300 } } });
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(2);
        expect(
          res.body.data.every((s) => s.totalCost >= 100 && s.totalCost <= 300)
        ).toBe(true);
      });
    });
  });
});
