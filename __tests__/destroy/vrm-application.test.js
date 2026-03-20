/**
 * VRM Application Integration Test - Destroy Operations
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
    let org1, org2, token1, token2;

    beforeEach(async () => {
      org1 = await createOrganization('Downtown Auto', 'downtown-auto');
      org2 = await createOrganization('Elite Motors', 'elite-motors');
      await createUser(
        org1.id,
        'downtown_user',
        'pass123',
        'user@downtown.com'
      );
      await createUser(org2.id, 'elite_user', 'pass456', 'user@elite.com');
      const login1 = await login('downtown_user', 'pass123');
      const login2 = await login('elite_user', 'pass456');
      token1 = login1.body.token;
      token2 = login2.body.token;
    });

    test('users cannot delete customers from other organizations', async () => {
      const customer = await db.models.Customer.create({
        organizationId: org1.id,
        firstName: 'ToDelete',
        lastName: 'Customer',
        email: 'delete@downtown.com',
      });

      const res = await request(app)
        .delete(`/api/customers/${customer.externalId}`)
        .set(authHeader(token2));
      expect(res.status).toBe(404);

      const stillExists = await db.models.Customer.findByPk(customer.id);
      expect(stillExists).not.toBeNull();
    });
  });

  describe('Customer Management', () => {
    let org, token;

    beforeEach(async () => {
      org = await createOrganization('Test Org', 'test-org');
      await createUser(org.id, 'testuser', 'password', 'test@org.com');
      const loginRes = await login('testuser', 'password');
      token = loginRes.body.token;
    });

    test('delete customer', async () => {
      const customer = await db.models.Customer.create({
        organizationId: org.id,
        firstName: 'Delete',
        lastName: 'Me',
        email: 'delete@test.com',
      });

      const res = await request(app)
        .delete(`/api/customers/${customer.externalId}`)
        .set(authHeader(token));
      expect(res.status).toBe(200);

      const deleted = await db.models.Customer.findByPk(customer.id);
      expect(deleted).toBeNull();

      const paranoid = await db.models.Customer.findByPk(customer.id, {
        paranoid: false,
      });
      expect(paranoid).not.toBeNull();
      expect(paranoid.deletedAt).not.toBeNull();
    });
  });
});
