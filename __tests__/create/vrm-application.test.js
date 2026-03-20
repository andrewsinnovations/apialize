/**
 * VRM Application Integration Test - Create Operations
 */

const express = require('express');
const request = require('supertest');
const bodyParser = require('body-parser');
const { list, single, create, patch, destroy, search } = require('../../src');
const { createVrmDatabase } = require('../fixtures/vrm-database');

// Simple session store for testing
let sessions = new Map();

// Generate a simple token (no external uuid dependency)
function generateToken() {
  return `tok_${Math.random().toString(36).slice(2)}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;
}

// Simulated password hashing (in production, use bcrypt)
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
    // Reset sessions
    sessions = new Map();

    // Create fresh database without sample data - we'll create our own
    db = await createVrmDatabase({ loadData: false });

    // Build the application
    app = buildApplication(db);
  });

  afterEach(async () => {
    if (db && db.sequelize) {
      await db.sequelize.close();
    }
  });

  /**
   * Builds the Express application with all VRM endpoints
   */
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

    // Login endpoint
    app.post('/auth/login', async (req, res) => {
      try {
        const { username, password } = req.body;

        if (!username || !password) {
          return res.status(400).json({
            success: false,
            error: 'Username and password are required',
          });
        }

        const user = await User.findOne({
          where: { username },
          include: [{ model: Organization, as: 'organization' }],
        });

        if (!user) {
          return res.status(401).json({
            success: false,
            error: 'Invalid credentials',
          });
        }

        if (!verifyPassword(password, user.password)) {
          return res.status(401).json({
            success: false,
            error: 'Invalid credentials',
          });
        }

        if (!user.isActive) {
          return res.status(403).json({
            success: false,
            error: 'Account is disabled',
          });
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
        res.status(500).json({
          success: false,
          error: 'Internal server error',
        });
      }
    });

    app.post('/auth/logout', (req, res) => {
      const token = extractToken(req);
      if (token) {
        sessions.delete(token);
      }
      res.json({ success: true });
    });

    app.get('/auth/me', (req, res) => {
      const token = extractToken(req);
      const session = token ? sessions.get(token) : null;

      if (!session) {
        return res.status(401).json({
          success: false,
          error: 'Not authenticated',
        });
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

    function extractToken(req) {
      const authHeader = req.headers.authorization;
      if (!authHeader) return null;
      const match = authHeader.match(/^Bearer (.+)$/i);
      return match ? match[1] : null;
    }

    const requireAuth = (req, res, next) => {
      const token = extractToken(req);

      if (!token) {
        return res.status(401).json({
          success: false,
          error: 'Authorization token required',
        });
      }

      const session = sessions.get(token);

      if (!session) {
        return res.status(401).json({
          success: false,
          error: 'Invalid or expired token',
        });
      }

      req.session = session;
      next();
    };

    const scopeToOrganization = (req, res, next) => {
      const { organizationId } = req.session;

      req.apialize.apply_where({ organizationId: organizationId });

      if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
        req.apialize.values = {
          ...(req.apialize.values || {}),
          organizationId: organizationId,
        };
      }

      next();
    };

    const authAndScope = [requireAuth, scopeToOrganization];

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

    const vehicleScopeMiddleware = async (req, res, next) => {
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
      middleware: [requireAuth, vehicleScopeMiddleware],
      id_mapping: 'externalId',
    };

    app.use('/api/vehicles', list(Vehicle, vehicleOptions));
    app.use('/api/vehicles', search(Vehicle, vehicleOptions));
    app.use('/api/vehicles', create(Vehicle, vehicleOptions));
    app.use('/api/vehicles', single(Vehicle, vehicleOptions));
    app.use('/api/vehicles', patch(Vehicle, vehicleOptions));
    app.use('/api/vehicles', destroy(Vehicle, vehicleOptions));

    const serviceRecordScopeMiddleware = async (req, res, next) => {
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
      middleware: [requireAuth, serviceRecordScopeMiddleware],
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
      middleware: [requireAuth],
      id_mapping: 'externalId',
    };

    app.use('/api/parts', list(Part, partsOptions));
    app.use('/api/parts', search(Part, partsOptions));
    app.use('/api/parts', create(Part, partsOptions));
    app.use('/api/parts', single(Part, partsOptions));
    app.use('/api/parts', patch(Part, partsOptions));
    app.use('/api/parts', destroy(Part, partsOptions));

    app.use((err, req, res, next) => {
      console.error('App error:', err);
      res.status(500).json({
        success: false,
        error: err.message || 'Internal server error',
      });
    });

    return app;
  }

  // Helper functions
  function extractToken(req) {
    const authHeader = req.headers.authorization;
    if (!authHeader) return null;
    const match = authHeader.match(/^Bearer (.+)$/i);
    return match ? match[1] : null;
  }

  const requireAuth = (req, res, next) => {
    const token = extractToken(req);

    if (!token) {
      return res.status(401).json({
        success: false,
        error: 'Authorization token required',
      });
    }

    const session = sessions.get(token);

    if (!session) {
      return res.status(401).json({
        success: false,
        error: 'Invalid or expired token',
      });
    }

    req.session = session;
    next();
  };

  const scopeToOrganization = (req, res, next) => {
    const { organizationId } = req.session;

    req.apialize.apply_where({ organizationId: organizationId });

    if (['POST', 'PUT', 'PATCH'].includes(req.method)) {
      req.apialize.values = {
        ...(req.apialize.values || {}),
        organizationId: organizationId,
      };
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
    const res = await request(app)
      .post('/auth/login')
      .send({ username, password });
    return res;
  }

  function authHeader(token) {
    return { Authorization: `Bearer ${token}` };
  }

  describe('Authentication', () => {
    let org1;
    let user1;

    beforeEach(async () => {
      org1 = await createOrganization('Test Dealership', 'test-dealership');
      user1 = await createUser(
        org1.id,
        'testuser',
        'password123',
        'test@example.com'
      );
    });

    test('successful login returns token and user info', async () => {
      const res = await login('testuser', 'password123');

      expect(res.status).toBe(200);
      expect(res.body.success).toBe(true);
      expect(res.body.token).toBeDefined();
      expect(res.body.user.username).toBe('testuser');
      expect(res.body.user.organization.name).toBe('Test Dealership');
    });

    test('login with wrong password fails', async () => {
      const res = await login('testuser', 'wrongpassword');

      expect(res.status).toBe(401);
      expect(res.body.success).toBe(false);
      expect(res.body.error).toBe('Invalid credentials');
    });

    test('login with non-existent user fails', async () => {
      const res = await login('nonexistent', 'password123');

      expect(res.status).toBe(401);
      expect(res.body.error).toBe('Invalid credentials');
    });

    test('login with disabled account fails', async () => {
      await user1.update({ isActive: false });

      const res = await login('testuser', 'password123');

      expect(res.status).toBe(403);
      expect(res.body.error).toBe('Account is disabled');
    });

    test('get current user info with valid token', async () => {
      const loginRes = await login('testuser', 'password123');
      const token = loginRes.body.token;

      const res = await request(app).get('/auth/me').set(authHeader(token));

      expect(res.status).toBe(200);
      expect(res.body.user.username).toBe('testuser');
    });

    test('get current user info without token fails', async () => {
      const res = await request(app).get('/auth/me');

      expect(res.status).toBe(401);
    });

    test('logout invalidates token', async () => {
      const loginRes = await login('testuser', 'password123');
      const token = loginRes.body.token;

      let meRes = await request(app).get('/auth/me').set(authHeader(token));
      expect(meRes.status).toBe(200);

      await request(app).post('/auth/logout').set(authHeader(token));

      meRes = await request(app).get('/auth/me').set(authHeader(token));
      expect(meRes.status).toBe(401);
    });
  });

  describe('Multi-Tenant Data Isolation', () => {
    let org1, org2;
    let user1, user2;
    let token1, token2;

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

    test('creating a customer automatically assigns to user organization', async () => {
      const res = await request(app)
        .post('/api/customers')
        .set(authHeader(token1))
        .send({
          firstName: 'New',
          lastName: 'Customer',
          email: 'new@example.com',
        });

      expect(res.status).toBe(201);

      const customer = await db.models.Customer.findOne({
        where: { externalId: res.body.id },
      });
      expect(customer).not.toBeNull();
      expect(customer.organizationId).toBe(org1.id);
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

    test('create a new customer', async () => {
      const res = await request(app)
        .post('/api/customers')
        .set(authHeader(token))
        .send({
          firstName: 'Alice',
          lastName: 'Wonder',
          email: 'alice@wonder.com',
          phoneNumber: '+1-555-1234',
          membershipTier: 'gold',
        });

      expect(res.status).toBe(201);
      expect(res.body.success).toBe(true);
      expect(res.body.id).toBeDefined();

      const getRes = await request(app)
        .get(`/api/customers/${res.body.id}`)
        .set(authHeader(token));

      expect(getRes.status).toBe(200);
      expect(getRes.body.record.firstName).toBe('Alice');
      expect(getRes.body.record.lastName).toBe('Wonder');
      expect(getRes.body.record.email).toBe('alice@wonder.com');
    });
  });
});
