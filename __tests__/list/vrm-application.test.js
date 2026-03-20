/**
 * VRM Application Integration Test - List Operations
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
  let db;
  let app;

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
      ServicePart,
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

    app.post('/auth/logout', (req, res) => {
      const token = extractTokenFromReq(req);
      if (token) {
        sessions.delete(token);
      }
      res.json({ success: true });
    });
    app.get('/auth/me', (req, res) => {
      const token = extractTokenFromReq(req);
      const session = token ? sessions.get(token) : null;
      if (!session) {
        return res
          .status(401)
          .json({ success: false, error: 'Not authenticated' });
      }
      res.json({
        success: true,
        user: {
          userId: session.userId,
          username: session.username,
          organizationId: session.organizationId,
          organizationName: session.organizationName,
        },
      });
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

    const vehicleScopeMw = async (req, res, next) => {
      const { organizationId } = req.session;
      const customers = await Customer.findAll({
        where: { organizationId },
        attributes: ['id'],
      });
      const customerIds = customers.map((c) => c.id);
      const customerVehicles = await CustomerVehicle.findAll({
        where: { customerId: customerIds },
        attributes: ['vehicleId'],
      });
      const vehicleIds = customerVehicles.map((cv) => cv.vehicleId);
      if (vehicleIds.length > 0) {
        req.apialize.apply_where({ id: vehicleIds });
      } else {
        req.apialize.apply_where({ id: -1 });
      }
      next();
    };
    const vehicleOptions = {
      middleware: [requireAuthMw, vehicleScopeMw],
      id_mapping: 'externalId',
    };
    app.use('/api/vehicles', list(Vehicle, vehicleOptions));
    app.use('/api/vehicles', search(Vehicle, vehicleOptions));
    app.use('/api/vehicles', create(Vehicle, vehicleOptions));
    app.use('/api/vehicles', single(Vehicle, vehicleOptions));
    app.use('/api/vehicles', patch(Vehicle, vehicleOptions));
    app.use('/api/vehicles', destroy(Vehicle, vehicleOptions));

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
    app.use(
      '/api/service-records',
      single(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );
    app.use(
      '/api/service-records',
      patch(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );
    app.use(
      '/api/service-records',
      destroy(ServiceRecord, serviceRecordOptions, serviceRecordModelOptions)
    );

    const partsOptions = {
      middleware: [requireAuthMw],
      id_mapping: 'externalId',
    };
    app.use('/api/parts', list(Part, partsOptions));
    app.use('/api/parts', search(Part, partsOptions));
    app.use('/api/parts', create(Part, partsOptions));
    app.use('/api/parts', single(Part, partsOptions));
    app.use('/api/parts', patch(Part, partsOptions));
    app.use('/api/parts', destroy(Part, partsOptions));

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

  describe('Multi-Tenant Data Isolation', () => {
    let org1, org2, user1, user2, token1, token2;

    beforeEach(async () => {
      org1 = await createOrganization('Downtown Auto', 'downtown-auto');
      org2 = await createOrganization('Elite Motors', 'elite-motors');
      user1 = await createUser(
        org1.id,
        'downtown_user',
        'pass123',
        'user@downtown.com'
      );
      user2 = await createUser(
        org2.id,
        'elite_user',
        'pass456',
        'user@elite.com'
      );
      const login1 = await login('downtown_user', 'pass123');
      const login2 = await login('elite_user', 'pass456');
      token1 = login1.body.token;
      token2 = login2.body.token;
    });

    test('users can only see customers from their organization', async () => {
      await db.models.Customer.bulkCreate([
        {
          organizationId: org1.id,
          firstName: 'John',
          lastName: 'Doe',
          email: 'john@downtown.com',
        },
        {
          organizationId: org1.id,
          firstName: 'Jane',
          lastName: 'Smith',
          email: 'jane@downtown.com',
        },
      ]);
      await db.models.Customer.bulkCreate([
        {
          organizationId: org2.id,
          firstName: 'Bob',
          lastName: 'Wilson',
          email: 'bob@elite.com',
        },
      ]);

      const res1 = await request(app)
        .get('/api/customers')
        .set(authHeader(token1));
      expect(res1.status).toBe(200);
      expect(res1.body.meta.paging.count).toBe(2);
      expect(res1.body.data.map((c) => c.firstName).sort()).toEqual([
        'Jane',
        'John',
      ]);

      const res2 = await request(app)
        .get('/api/customers')
        .set(authHeader(token2));
      expect(res2.status).toBe(200);
      expect(res2.body.meta.paging.count).toBe(1);
      expect(res2.body.data[0].firstName).toBe('Bob');
    });
  });

  describe('Customer Management', () => {
    let org, user, token;

    beforeEach(async () => {
      org = await createOrganization('Test Org', 'test-org');
      user = await createUser(org.id, 'testuser', 'password', 'test@org.com');
      const loginRes = await login('testuser', 'password');
      token = loginRes.body.token;
    });

    test('list all customers with pagination', async () => {
      for (let i = 1; i <= 15; i++) {
        await db.models.Customer.create({
          organizationId: org.id,
          firstName: `Customer`,
          lastName: `${i}`,
          email: `customer${i}@test.com`,
        });
      }

      const page1 = await request(app)
        .get('/api/customers?api:page=1&api:page_size=10')
        .set(authHeader(token));
      expect(page1.status).toBe(200);
      expect(page1.body.data.length).toBe(10);
      expect(page1.body.meta.paging.count).toBe(15);
      expect(page1.body.meta.paging.page).toBe(1);

      const page2 = await request(app)
        .get('/api/customers?api:page=2&api:page_size=10')
        .set(authHeader(token));
      expect(page2.status).toBe(200);
      expect(page2.body.data.length).toBe(5);
    });
  });

  describe('Vehicle Management', () => {
    let org, user, token, customer;

    beforeEach(async () => {
      org = await createOrganization('Auto Shop', 'auto-shop');
      user = await createUser(
        org.id,
        'mechanic',
        'wrench123',
        'mechanic@shop.com'
      );
      const loginRes = await login('mechanic', 'wrench123');
      token = loginRes.body.token;
      customer = await db.models.Customer.create({
        organizationId: org.id,
        firstName: 'Car',
        lastName: 'Owner',
        email: 'owner@cars.com',
      });
    });

    test('vehicles linked to org customers are accessible', async () => {
      const vehicle = await db.models.Vehicle.create({
        vin: '1HGBH41JXMN109186',
        make: 'Honda',
        model: 'Accord',
        year: 2021,
        color: 'Silver',
        mileage: 15000,
      });
      await db.models.CustomerVehicle.create({
        customerId: customer.id,
        vehicleId: vehicle.id,
        relationship: 'owner',
        startDate: '2021-01-01',
      });

      const res = await request(app)
        .get('/api/vehicles')
        .set(authHeader(token));
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(1);
      expect(res.body.data[0].make).toBe('Honda');
      expect(res.body.data[0].model).toBe('Accord');
    });

    test('vehicles not linked to org customers are not accessible', async () => {
      const org2 = await createOrganization('Other Shop', 'other-shop');
      const customer2 = await db.models.Customer.create({
        organizationId: org2.id,
        firstName: 'Other',
        lastName: 'Customer',
        email: 'other@customer.com',
      });
      const vehicle = await db.models.Vehicle.create({
        vin: '5YJSA1E14HF123456',
        make: 'Tesla',
        model: 'Model S',
        year: 2022,
        color: 'White',
      });
      await db.models.CustomerVehicle.create({
        customerId: customer2.id,
        vehicleId: vehicle.id,
        relationship: 'owner',
        startDate: '2022-01-01',
      });

      const res = await request(app)
        .get('/api/vehicles')
        .set(authHeader(token));
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(0);
    });
  });

  describe('Service Records', () => {
    let org, user, token, customer, vehicle;

    beforeEach(async () => {
      org = await createOrganization('Service Center', 'service-center');
      user = await createUser(
        org.id,
        'advisor',
        'service123',
        'advisor@service.com'
      );
      const loginRes = await login('advisor', 'service123');
      token = loginRes.body.token;
      customer = await db.models.Customer.create({
        organizationId: org.id,
        firstName: 'Service',
        lastName: 'Customer',
        email: 'service@customer.com',
      });
      vehicle = await db.models.Vehicle.create({
        vin: '1FTFW1ET5EFC12345',
        make: 'Ford',
        model: 'F-150',
        year: 2020,
        mileage: 42000,
      });
      await db.models.CustomerVehicle.create({
        customerId: customer.id,
        vehicleId: vehicle.id,
        relationship: 'owner',
        startDate: '2020-01-01',
      });
    });

    test('list service records for customer', async () => {
      await db.models.ServiceRecord.bulkCreate([
        {
          vehicleId: vehicle.id,
          customerId: customer.id,
          serviceType: 'maintenance',
          description: 'Oil change',
          serviceDate: '2025-01-15',
          laborCost: 45.0,
          totalCost: 75.0,
          status: 'completed',
        },
        {
          vehicleId: vehicle.id,
          customerId: customer.id,
          serviceType: 'repair',
          description: 'Brake replacement',
          serviceDate: '2025-06-20',
          laborCost: 180.0,
          totalCost: 450.0,
          status: 'completed',
        },
      ]);

      const res = await request(app)
        .get('/api/service-records')
        .set(authHeader(token));
      expect(res.status).toBe(200);
      expect(res.body.meta.paging.count).toBe(2);
      expect(res.body.data.map((s) => s.serviceType).sort()).toEqual([
        'maintenance',
        'repair',
      ]);
    });

    test('service records include vehicle and customer details', async () => {
      await db.models.ServiceRecord.create({
        vehicleId: vehicle.id,
        customerId: customer.id,
        serviceType: 'inspection',
        description: 'Annual inspection',
        serviceDate: '2025-11-01',
        status: 'completed',
      });

      const res = await request(app)
        .get('/api/service-records')
        .set(authHeader(token));
      expect(res.status).toBe(200);
      expect(res.body.data[0].vehicle.make).toBe('Ford');
      expect(res.body.data[0].customer.firstName).toBe('Service');
    });
  });

  describe('Parts Inventory (Global/Shared)', () => {
    let org1, org2, user1, user2, token1, token2;

    beforeEach(async () => {
      org1 = await createOrganization('Shop 1', 'shop-1');
      org2 = await createOrganization('Shop 2', 'shop-2');
      user1 = await createUser(org1.id, 'user1', 'pass1', 'user1@shop1.com');
      user2 = await createUser(org2.id, 'user2', 'pass2', 'user2@shop2.com');
      const login1 = await login('user1', 'pass1');
      const login2 = await login('user2', 'pass2');
      token1 = login1.body.token;
      token2 = login2.body.token;
    });

    test('parts are accessible to all organizations', async () => {
      await db.models.Part.bulkCreate([
        {
          partNumber: 'BRK-001',
          name: 'Brake Pads',
          category: 'brakes',
          unitPrice: 89.99,
          quantityInStock: 50,
        },
        {
          partNumber: 'OIL-001',
          name: 'Oil Filter',
          category: 'engine',
          unitPrice: 12.99,
          quantityInStock: 100,
        },
      ]);

      const res1 = await request(app).get('/api/parts').set(authHeader(token1));
      expect(res1.status).toBe(200);
      expect(res1.body.meta.paging.count).toBe(2);

      const res2 = await request(app).get('/api/parts').set(authHeader(token2));
      expect(res2.status).toBe(200);
      expect(res2.body.meta.paging.count).toBe(2);
    });
  });

  describe('Authorization Edge Cases', () => {
    test('unauthenticated request returns 401', async () => {
      const res = await request(app).get('/api/customers');
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Authorization token required');
    });

    test('invalid token returns 401', async () => {
      const res = await request(app)
        .get('/api/customers')
        .set({ Authorization: 'Bearer invalid_token_123' });
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Invalid or expired token');
    });

    test('malformed authorization header returns 401', async () => {
      const res = await request(app)
        .get('/api/customers')
        .set({ Authorization: 'Basic user:pass' });
      expect(res.status).toBe(401);
    });
  });

  describe('Full User Journey', () => {
    test('complete workflow: login, manage customers and vehicles, create service', async () => {
      const org = await createOrganization(
        'Premium Auto Service',
        'premium-auto'
      );
      await createUser(
        org.id,
        'service_advisor',
        'welcome123',
        'advisor@premium.com'
      );

      const loginRes = await request(app)
        .post('/auth/login')
        .send({ username: 'service_advisor', password: 'welcome123' });
      expect(loginRes.status).toBe(200);
      const token = loginRes.body.token;

      const customerRes = await request(app)
        .post('/api/customers')
        .set(authHeader(token))
        .send({
          firstName: 'Michael',
          lastName: 'Roberts',
          email: 'michael.roberts@email.com',
          phoneNumber: '+1-555-9999',
          membershipTier: 'silver',
        });
      expect(customerRes.status).toBe(201);
      const customerExternalId = customerRes.body.id;
      const createdCustomer = await db.models.Customer.findOne({
        where: { externalId: customerExternalId },
      });
      const customerInternalId = createdCustomer.id;

      const listRes = await request(app)
        .get('/api/customers')
        .set(authHeader(token));
      expect(listRes.status).toBe(200);
      expect(listRes.body.data.length).toBe(1);
      expect(listRes.body.data[0].firstName).toBe('Michael');

      const vehicle = await db.models.Vehicle.create({
        vin: 'WBAJA5C50HWB12345',
        make: 'BMW',
        model: '3 Series',
        year: 2023,
        color: 'Black',
        mileage: 5000,
        engineType: 'plugin-hybrid',
      });
      await db.models.CustomerVehicle.create({
        customerId: customerInternalId,
        vehicleId: vehicle.id,
        relationship: 'owner',
        startDate: new Date().toISOString().split('T')[0],
        isPrimary: true,
      });

      const vehiclesRes = await request(app)
        .get('/api/vehicles')
        .set(authHeader(token));
      expect(vehiclesRes.status).toBe(200);
      expect(vehiclesRes.body.data.length).toBe(1);
      expect(vehiclesRes.body.data[0].make).toBe('BMW');

      const serviceRes = await request(app)
        .post('/api/service-records')
        .set(authHeader(token))
        .send({
          vehicleId: vehicle.id,
          customerId: customerInternalId,
          serviceType: 'maintenance',
          description: 'First scheduled service at 5000 miles',
          serviceDate: new Date().toISOString().split('T')[0],
          laborCost: 120.0,
          partsCost: 85.0,
          totalCost: 205.0,
          laborHours: 1.5,
          mileageAtService: 5000,
          technicianName: 'Expert Tech',
          status: 'completed',
        });
      expect(serviceRes.status).toBe(201);

      const updateRes = await request(app)
        .patch(`/api/customers/${customerExternalId}`)
        .set(authHeader(token))
        .send({ membershipTier: 'gold' });
      expect(updateRes.status).toBe(200);

      const servicesRes = await request(app)
        .get('/api/service-records')
        .set(authHeader(token));
      expect(servicesRes.status).toBe(200);
      expect(servicesRes.body.data.length).toBe(1);
      expect(servicesRes.body.data[0].description).toContain('5000 miles');

      const searchRes = await request(app)
        .post('/api/customers/search')
        .set(authHeader(token))
        .send({ filtering: { membershipTier: 'gold' } });
      expect(searchRes.status).toBe(200);
      expect(searchRes.body.data.length).toBe(1);
      expect(searchRes.body.data[0].firstName).toBe('Michael');

      await request(app).post('/auth/logout').set(authHeader(token));
      const afterLogoutRes = await request(app)
        .get('/api/customers')
        .set(authHeader(token));
      expect(afterLogoutRes.status).toBe(401);
    });
  });

  describe('List Operation Advanced Features', () => {
    let org, user, token;

    beforeEach(async () => {
      org = await createOrganization('Advanced Test Org', 'advanced-test');
      user = await createUser(org.id, 'advanceduser', 'adv123', 'adv@test.com');
      const loginRes = await login('advanceduser', 'adv123');
      token = loginRes.body.token;
    });

    describe('allow_filtering and allow_ordering', () => {
      test('allowFiltering: false disables query string filtering', async () => {
        const testApp = express();
        testApp.use(bodyParser.json());
        testApp.use(
          '/test-parts',
          list(db.models.Part, {
            middleware: [requireAuth],
            allow_filtering: false,
          })
        );
        await db.models.Part.bulkCreate([
          {
            partNumber: 'P1',
            name: 'Part 1',
            category: 'brakes',
            unitPrice: 10,
          },
          {
            partNumber: 'P2',
            name: 'Part 2',
            category: 'engine',
            unitPrice: 20,
          },
        ]);
        const res = await request(testApp)
          .get('/test-parts?category=brakes')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(2);
      });

      test('allow_ordering: false disables custom ordering', async () => {
        await db.models.Customer.bulkCreate([
          {
            organizationId: org.id,
            firstName: 'Zulu',
            lastName: 'Last',
            email: 'zulu@test.com',
          },
          {
            organizationId: org.id,
            firstName: 'Alpha',
            lastName: 'First',
            email: 'alpha@test.com',
          },
        ]);
        const testApp = express();
        testApp.use(bodyParser.json());
        const authAndScope = [requireAuth, scopeToOrganization];
        testApp.use(
          '/test-customers',
          list(db.models.Customer, {
            middleware: authAndScope,
            allow_ordering: false,
            default_order_by: 'id',
            default_order_dir: 'ASC',
          })
        );
        const res = await request(testApp)
          .get('/test-customers?api:order_by=firstName&api:order_dir=DESC')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.data[0].firstName).toBe('Zulu');
        expect(res.body.data[1].firstName).toBe('Alpha');
      });
    });

    describe('meta_show_filters and meta_show_ordering', () => {
      test('meta_show_filters: true includes applied filters in response', async () => {
        await db.models.Customer.bulkCreate([
          {
            organizationId: org.id,
            firstName: 'John',
            lastName: 'Doe',
            email: 'john@test.com',
            membershipTier: 'gold',
          },
        ]);
        const testApp = express();
        testApp.use(bodyParser.json());
        const authAndScope = [requireAuth, scopeToOrganization];
        testApp.use(
          '/test-customers',
          list(db.models.Customer, {
            middleware: authAndScope,
            meta_show_filters: true,
          })
        );
        const res = await request(testApp)
          .get('/test-customers?membershipTier=gold&firstName:icontains=jo')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.filtering).toBeDefined();
        expect(res.body.meta.filtering.membershipTier).toBe('gold');
        expect(res.body.meta.filtering.firstName).toEqual({ icontains: 'jo' });
      });

      test('meta_show_ordering: true includes ordering info in response', async () => {
        await db.models.Customer.create({
          organizationId: org.id,
          firstName: 'Test',
          lastName: 'User',
          email: 'test@test.com',
        });
        const testApp = express();
        testApp.use(bodyParser.json());
        const authAndScope = [requireAuth, scopeToOrganization];
        testApp.use(
          '/test-customers',
          list(db.models.Customer, {
            middleware: authAndScope,
            meta_show_ordering: true,
          })
        );
        const res = await request(testApp)
          .get('/test-customers?api:order_by=firstName&api:order_dir=DESC')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.ordering).toBeDefined();
        expect(res.body.meta.ordering).toEqual([
          { order_by: 'firstName', direction: 'DESC' },
        ]);
      });
    });

    describe('pre and post hooks', () => {
      test('pre hook can modify context before list execution', async () => {
        await db.models.Customer.bulkCreate([
          {
            organizationId: org.id,
            firstName: 'Alice',
            lastName: 'Pre',
            email: 'alice@test.com',
          },
          {
            organizationId: org.id,
            firstName: 'Bob',
            lastName: 'Hook',
            email: 'bob@test.com',
          },
        ]);
        const testApp = express();
        testApp.use(bodyParser.json());
        const authAndScope = [requireAuth, scopeToOrganization];
        testApp.use(
          '/test-customers',
          list(db.models.Customer, {
            middleware: authAndScope,
            pre: async (context) => {
              return { preExecuted: true, timestamp: Date.now() };
            },
            post: async (context) => {
              expect(context.preResult).toBeDefined();
              expect(context.preResult.preExecuted).toBe(true);
              context.payload.meta.hookExecuted = true;
              context.payload.meta.recordCount = context.payload.data.length;
            },
          })
        );
        const res = await request(testApp)
          .get('/test-customers')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.hookExecuted).toBe(true);
        expect(res.body.meta.recordCount).toBe(2);
      });
    });

    describe('advanced filtering operators', () => {
      beforeEach(async () => {
        await db.models.Customer.bulkCreate([
          {
            organizationId: org.id,
            firstName: 'Alice',
            lastName: 'Anderson',
            email: 'alice@test.com',
            membershipTier: 'platinum',
          },
          {
            organizationId: org.id,
            firstName: 'Bob',
            lastName: 'Brown',
            email: 'bob@test.com',
            membershipTier: 'gold',
          },
          {
            organizationId: org.id,
            firstName: 'Charlie',
            lastName: 'Chen',
            email: 'charlie@test.com',
            membershipTier: 'bronze',
          },
          {
            organizationId: org.id,
            firstName: 'Diana',
            lastName: 'Davis',
            email: 'diana@test.com',
            membershipTier: 'silver',
          },
        ]);
      });

      test('ieq - case-insensitive equality', async () => {
        const res = await request(app)
          .get('/api/customers?firstName:ieq=ALICE')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(1);
        expect(res.body.data[0].firstName).toBe('Alice');
      });

      test('starts_with operator', async () => {
        const res = await request(app)
          .get('/api/customers?lastName:starts_with=A')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(1);
        expect(res.body.data[0].lastName).toBe('Anderson');
      });

      test('ends_with operator', async () => {
        const res = await request(app)
          .get('/api/customers?lastName:ends_with=son')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(1);
        expect(res.body.data[0].lastName).toBe('Anderson');
      });

      test('not_in operator', async () => {
        const res = await request(app)
          .get('/api/customers?membershipTier:not_in=gold,platinum')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(2);
        const tiers = res.body.data.map((c) => c.membershipTier).sort();
        expect(tiers).toEqual(['bronze', 'silver']);
      });

      test('not_contains operator', async () => {
        const res = await request(app)
          .get('/api/customers?email:not_contains=alice')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(3);
        expect(res.body.data.every((c) => !c.email.includes('alice'))).toBe(
          true
        );
      });
    });

    describe('flattening - flatten included relationship data', () => {
      test('flattening with belongsTo association', async () => {
        const customer = await db.models.Customer.create({
          organizationId: org.id,
          firstName: 'Flatten',
          lastName: 'Test',
          email: 'flatten@test.com',
        });
        const vehicle = await db.models.Vehicle.create({
          vin: 'FLAT1234567890123',
          make: 'Honda',
          model: 'Accord',
          year: 2022,
        });
        await db.models.CustomerVehicle.create({
          customerId: customer.id,
          vehicleId: vehicle.id,
          relationship: 'owner',
          startDate: '2022-01-01',
        });
        await db.models.ServiceRecord.create({
          vehicleId: vehicle.id,
          customerId: customer.id,
          serviceType: 'maintenance',
          description: 'Flattening test service',
          serviceDate: '2025-05-01',
          totalCost: 150.0,
          status: 'completed',
        });

        const serviceRecordScopeMiddleware = async (req, res, next) => {
          const { organizationId } = req.session;
          const customers = await db.models.Customer.findAll({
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

        const testApp = express();
        testApp.use(bodyParser.json());
        testApp.use(
          '/test-services',
          list(
            db.models.ServiceRecord,
            {
              middleware: [requireAuth, serviceRecordScopeMiddleware],
              flattening: [
                {
                  model: db.models.Vehicle,
                  as: 'vehicle',
                  attributes: [
                    ['make', 'vehicle_make'],
                    ['model', 'vehicle_model'],
                  ],
                },
                {
                  model: db.models.Customer,
                  as: 'customer',
                  attributes: [['firstName', 'customer_first_name']],
                },
              ],
            },
            {
              include: [
                { model: db.models.Vehicle, as: 'vehicle' },
                { model: db.models.Customer, as: 'customer' },
              ],
            }
          )
        );

        const res = await request(testApp)
          .get('/test-services')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.data.length).toBe(1);
        const record = res.body.data[0];
        expect(record.vehicle_make).toBe('Honda');
        expect(record.vehicle_model).toBe('Accord');
        expect(record.customer_first_name).toBe('Flatten');
        expect(record.vehicle).toBeUndefined();
        expect(record.customer).toBeUndefined();
      });
    });

    describe('disable_subquery', () => {
      test('disable_subquery: false enables subquery optimization', async () => {
        const customer = await db.models.Customer.create({
          organizationId: org.id,
          firstName: 'Subquery',
          lastName: 'Test',
          email: 'subquery@test.com',
        });
        const vehicle1 = await db.models.Vehicle.create({
          vin: 'SUB00112345678901',
          make: 'Toyota',
          model: 'Corolla',
          year: 2020,
        });
        const vehicle2 = await db.models.Vehicle.create({
          vin: 'SUB00212345678901',
          make: 'Toyota',
          model: 'Camry',
          year: 2021,
        });
        await db.models.CustomerVehicle.bulkCreate([
          {
            customerId: customer.id,
            vehicleId: vehicle1.id,
            relationship: 'owner',
            startDate: '2020-01-01',
          },
          {
            customerId: customer.id,
            vehicleId: vehicle2.id,
            relationship: 'owner',
            startDate: '2021-01-01',
          },
        ]);
        await db.models.ServiceRecord.bulkCreate([
          {
            vehicleId: vehicle1.id,
            customerId: customer.id,
            serviceType: 'maintenance',
            description: 'Service 1',
            serviceDate: '2025-01-01',
            totalCost: 100,
            status: 'completed',
          },
          {
            vehicleId: vehicle1.id,
            customerId: customer.id,
            serviceType: 'repair',
            description: 'Service 2',
            serviceDate: '2025-02-01',
            totalCost: 200,
            status: 'completed',
          },
          {
            vehicleId: vehicle2.id,
            customerId: customer.id,
            serviceType: 'inspection',
            description: 'Service 3',
            serviceDate: '2025-03-01',
            totalCost: 50,
            status: 'completed',
          },
        ]);

        const serviceRecordScopeMiddleware = async (req, res, next) => {
          const { organizationId } = req.session;
          const customers = await db.models.Customer.findAll({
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

        const testApp = express();
        testApp.use(bodyParser.json());
        testApp.use(
          '/test-services',
          list(
            db.models.ServiceRecord,
            {
              middleware: [requireAuth, serviceRecordScopeMiddleware],
              disable_subquery: false,
            },
            {
              include: [
                { model: db.models.Vehicle, as: 'vehicle' },
                { model: db.models.Customer, as: 'customer' },
              ],
            }
          )
        );

        const res = await request(testApp)
          .get('/test-services')
          .set(authHeader(token));
        expect(res.status).toBe(200);
        expect(res.body.meta.paging.count).toBe(3);
        expect(res.body.data.length).toBe(3);
        expect(res.body.data[0].vehicle).toBeDefined();
        expect(res.body.data[0].customer).toBeDefined();
      });
    });
  });
});
