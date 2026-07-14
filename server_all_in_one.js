import Fastify from 'fastify';
import fastifyCompress from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import mongoose from 'mongoose';
import Redis from 'ioredis';
import amqp from 'amqplib';
import dotenv from 'dotenv';
import crypto from 'crypto';
import net from 'net';

dotenv.config();

// ============================================================================
// 1. CONFIGURATION, INFRASTRUCTURE MOCK & CRYPTO UTILS
// ============================================================================
const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/arogyax';
const redisUri = process.env.REDIS_URI || 'redis://127.0.0.1:6379';
const rabbitmqUri = process.env.RABBITMQ_URI || 'amqp://127.0.0.1:5672';
const QUEUE_NAME = 'email_otp_queue';

let redisClient = null;
let rabbitConnection = null;
let rabbitChannel = null;

// High-Performance Cryptography using PBKDF2-HMAC-SHA512
const CRYPTO_ITERATIONS = 1000;
const CRYPTO_KEY_LEN = 64;
const CRYPTO_DIGEST = 'sha512';

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.pbkdf2Sync(password, salt, CRYPTO_ITERATIONS, CRYPTO_KEY_LEN, CRYPTO_DIGEST).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hash] = storedHash.split(':');
  const checkHash = crypto.pbkdf2Sync(password, salt, CRYPTO_ITERATIONS, CRYPTO_KEY_LEN, CRYPTO_DIGEST).toString('hex');
  const a = Buffer.from(hash, 'hex');
  const b = Buffer.from(checkHash, 'hex');
  return crypto.timingSafeEqual(a, b);
}

/**
 * TCP pre-flight connection check to see if a port is listening.
 */
function checkPortOpen(port, host) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(250);
    
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    
    socket.on('error', () => {
      socket.destroy();
      resolve(false);
    });
    
    socket.connect(port, host);
  });
}

/**
 * Mock Redis client for offline operation
 */
class MockRedis {
  constructor() {
    this.store = new Map();
    console.log('[Mock Redis Client] Running in-memory database storage with script support.');
  }

  async get(key) {
    const record = this.store.get(key);
    if (record && typeof record === 'object' && record.expiresAt) {
      if (record.expiresAt <= Date.now()) {
        this.store.delete(key);
        return null;
      }
      return record.value;
    }
    return record || null;
  }

  async setex(key, seconds, value) {
    this.store.set(key, {
      value: String(value),
      expiresAt: Date.now() + (seconds * 1000)
    });
    return 'OK';
  }

  async del(key) {
    return this.store.delete(key) ? 1 : 0;
  }

  async flushall() {
    this.store.clear();
    return 'OK';
  }

  async quit() {
    return 'OK';
  }

  on(event, callback) {
    if (event === 'connect') setTimeout(callback, 10);
  }

  defineCommand(name, options) {
    this[name] = (key, timeWindow, max, ban, continueExceeding, cb) => {
      const now = Date.now();
      let record = this.store.get(key);

      if (!record || typeof record !== 'object' || !record.count || record.expiresAt <= now) {
        record = {
          count: 0,
          expiresAt: now + parseInt(timeWindow, 10)
        };
      }

      record.count += 1;
      this.store.set(key, record);

      const current = record.count;
      const ttl = Math.max(0, record.expiresAt - now);
      const isBanned = (parseInt(ban, 10) !== -1) && (current - parseInt(max, 10) > parseInt(ban, 10));

      if (typeof cb === 'function') {
        setTimeout(() => cb(null, [current, ttl, isBanned]), 5);
      } else {
        return Promise.resolve([current, ttl, isBanned]);
      }
    };
  }
}

/**
 * Mock RabbitMQ Channel for offline operation
 */
class MockChannel {
  constructor() {
    this.consumers = [];
    this.messages = [];
  }
  async assertQueue(queue, options) {
    console.log(`[Mock AMQP Channel] Asserted queue: "${queue}"`);
    return { queue };
  }
  async prefetch(count) {
    console.log(`[Mock AMQP Channel] Prefetch limit set to: ${count}`);
  }
  sendToQueue(queue, content, options) {
    const msg = {
      content,
      properties: options,
      fields: { deliveryTag: Date.now() }
    };
    if (this.consumers.length > 0) {
      setTimeout(() => this.consumers[0](msg), 50);
    } else {
      this.messages.push(msg);
    }
    return true;
  }
  consume(queue, callback, options) {
    console.log(`[Mock AMQP Channel] Consumer registered for "${queue}"`);
    this.consumers.push(callback);
    if (this.messages.length > 0) {
      const pending = [...this.messages];
      this.messages = [];
      pending.forEach((msg) => setTimeout(() => callback(msg), 50));
    }
  }
  ack(msg) {}
  nack(msg, allUpTo, requeue) {}
  async close() {
    console.log('[Mock AMQP Channel] Channel closed.');
  }
}

class MockConnection {
  async createChannel() {
    return new MockChannel();
  }
  async close() {
    console.log('[Mock AMQP Connection] Connection closed.');
  }
}

// Connections Initialization
async function connectDB() {
  try {
    await mongoose.connect(mongoUri, {
      maxPoolSize: 100, // Increase connection pool size to 100 for high-RPS writes
      minPoolSize: 10
    });
    console.log('MongoDB connected successfully (Pool: 100).');
  } catch (error) {
    console.error('MongoDB connection failed:', error.message);
    throw error;
  }
}

async function initRedis() {
  let host = '127.0.0.1', port = 6379;
  try {
    const url = new URL(redisUri);
    host = url.hostname || '127.0.0.1';
    port = url.port ? parseInt(url.port, 10) : 6379;
  } catch (e) {}

  if (await checkPortOpen(port, host)) {
    redisClient = new Redis(redisUri, { maxRetriesPerRequest: null });
    redisClient.on('connect', () => console.log('Redis connected successfully.'));
    redisClient.on('error', (err) => console.error('[Redis Client Error]', err.message));
  } else {
    console.warn(`[Redis Alert] Server not found at ${host}:${port}. Using Mock Redis.`);
    redisClient = new MockRedis();
  }
  return redisClient;
}

async function connectRabbitMQ() {
  let host = '127.0.0.1', port = 5672;
  try {
    const url = new URL(rabbitmqUri);
    host = url.hostname || '127.0.0.1';
    port = url.port ? parseInt(url.port, 10) : 5672;
  } catch (e) {}

  if (await checkPortOpen(port, host)) {
    try {
      rabbitConnection = await amqp.connect(rabbitmqUri);
      rabbitChannel = await rabbitConnection.createChannel();
      await rabbitChannel.assertQueue(QUEUE_NAME, { durable: true });
      console.log(`RabbitMQ connected. Queue "${QUEUE_NAME}" is active.`);
      return;
    } catch (err) {}
  }
  console.warn(`[RabbitMQ Alert] Server not found at ${host}:${port}. Using Mock Queue.`);
  rabbitConnection = new MockConnection();
  rabbitChannel = await rabbitConnection.createChannel();
  await rabbitChannel.assertQueue(QUEUE_NAME);
}

// ============================================================================
// 2. MONGOOSE MODELS
// ============================================================================
const locationSchema = new mongoose.Schema({
  geo: {
    type: { type: String, enum: ['Point'], required: true, default: 'Point' },
    coordinates: {
      type: [Number],
      required: true,
      validate: {
        validator: (v) => v.length === 2 && v[0] >= -180 && v[0] <= 180 && v[1] >= -90 && v[1] <= 90,
        message: 'Coordinates must be [longitude, latitude].'
      }
    }
  },
  digipin: { type: String, required: true },
  city: { type: String, required: true },
  state: { type: String, required: true },
  pincode: { type: String, required: true }
}, { _id: false });

const patientProfileSchema = new mongoose.Schema({
  managedPatients: [{ type: mongoose.Schema.Types.ObjectId, ref: 'User' }]
}, { _id: false });

const doctorProfileSchema = new mongoose.Schema({
  specialty: { type: String, required: true },
  licenseNumber: { type: String, required: true }
}, { _id: false });

const driverProfileSchema = new mongoose.Schema({
  licenseNumber: { type: String, required: true },
  vehicleNumber: { type: String, required: true }
}, { _id: false });

const userSchema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  passwordHash: { type: String, required: true },
  roles: {
    type: [String],
    enum: ['patient', 'doctor', 'driver'],
    required: true,
    validate: [v => Array.isArray(v) && v.length > 0, 'At least one role is required.']
  },
  basicInfo: {
    name: { type: String, required: true },
    phone: { type: String, required: true }
  },
  staticLocation: { type: locationSchema, required: true },
  patientProfile: {
    type: patientProfileSchema,
    default: null,
    validate: {
      validator: function(v) { return !v || (this.roles && this.roles.includes('patient')); },
      message: 'patientProfile requires role "patient".'
    }
  },
  doctorProfile: {
    type: doctorProfileSchema,
    default: null,
    validate: {
      validator: function(v) { return !v || (this.roles && this.roles.includes('doctor')); },
      message: 'doctorProfile requires role "doctor".'
    }
  },
  driverProfile: {
    type: driverProfileSchema,
    default: null,
    validate: {
      validator: function(v) { return !v || (this.roles && this.roles.includes('driver')); },
      message: 'driverProfile requires role "driver".'
    }
  }
}, {
  timestamps: true,
  toJSON: { virtuals: true, transform: (doc, ret) => { delete ret.passwordHash; return ret; } }
});

userSchema.index({ 'staticLocation.geo': '2dsphere' });
userSchema.pre('save', function(next) {
  if (this.roles) {
    if (!this.roles.includes('patient')) this.patientProfile = null;
    if (!this.roles.includes('doctor')) this.doctorProfile = null;
    if (!this.roles.includes('driver')) this.driverProfile = null;
  }
  next();
});

const User = mongoose.model('User', userSchema);

const organizationSchema = new mongoose.Schema({
  orgType: { type: String, enum: ['hospital', 'clinic'], required: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
  passwordHash: { type: String, required: true },
  orgDetails: { name: { type: String, required: true }, phone: String, address: String },
  location: {
    geo: {
      type: { type: String, enum: ['Point'], required: true, default: 'Point' },
      coordinates: { type: [Number], required: true }
    }
  }
}, { timestamps: true });
organizationSchema.index({ 'location.geo': '2dsphere' });
const Organization = mongoose.model('Organization', organizationSchema);

const organizationStaffSchema = new mongoose.Schema({
  organizationId: { type: mongoose.Schema.Types.ObjectId, ref: 'Organization', required: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  staffRole: { type: String, required: true }
}, { timestamps: true });
organizationStaffSchema.index({ organizationId: 1, staffRole: 1 });
organizationStaffSchema.index({ organizationId: 1, userId: 1 }, { unique: true });
const OrganizationStaff = mongoose.model('OrganizationStaff', organizationStaffSchema);

const accessGrantSchema = new mongoose.Schema({
  granterId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  granteeId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  permissions: {
    type: [String],
    required: true,
    enum: ['read_own_records', 'write_prescription', 'read_emergency_location', 'trigger_break_glass']
  },
  expiresAt: { type: Date, required: true }
}, { timestamps: true });
accessGrantSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
const AccessGrant = mongoose.model('AccessGrant', accessGrantSchema);

// ============================================================================
// 3. UTILITIES & SERVICES
// ============================================================================
async function paginate({ model, query = {}, limit = 10, nextCursor = null, sortField = '_id', sortOrder = -1 }) {
  const parsedLimit = Math.min(Math.max(parseInt(limit, 10) || 10, 1), 100);
  const finalQuery = { ...query };

  if (nextCursor) {
    try {
      const decoded = Buffer.from(nextCursor, 'base64').toString('utf-8');
      if (sortField === '_id') {
        finalQuery._id = sortOrder === -1 ? { $lt: decoded } : { $gt: decoded };
      } else {
        const parts = decoded.split('_');
        if (parts.length === 2) {
          const [fieldValString, idVal] = parts;
          const fieldVal = !isNaN(Date.parse(fieldValString)) ? new Date(fieldValString) : fieldValString;
          if (sortOrder === -1) {
            finalQuery.$or = [{ [sortField]: { $lt: fieldVal } }, { [sortField]: fieldVal, _id: { $lt: idVal } }];
          } else {
            finalQuery.$or = [{ [sortField]: { $gt: fieldVal } }, { [sortField]: fieldVal, _id: { $gt: idVal } }];
          }
        }
      }
    } catch (e) {
      throw new Error('Invalid next_cursor parameter.');
    }
  }

  const items = await model.find(finalQuery).sort({ [sortField]: sortOrder, _id: sortOrder }).limit(parsedLimit + 1).lean();
  const hasNext = items.length > parsedLimit;
  const results = hasNext ? items.slice(0, parsedLimit) : items;

  let next_cursor = null;
  if (hasNext && results.length > 0) {
    const last = results[results.length - 1];
    const rawVal = sortField === '_id' ? last._id.toString() : `${last[sortField] instanceof Date ? last[sortField].toISOString() : last[sortField]}_${last._id.toString()}`;
    next_cursor = Buffer.from(rawVal).toString('base64');
  }

  return { results, next_cursor, limit: parsedLimit };
}

// Cache-aside Helpers
async function getCachedUserProfile(userId, fetchDbFn) {
  const cacheKey = `user:profile:${userId}`;
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      console.log(`Cache HIT for user profile: ${userId}`);
      return JSON.parse(cached);
    }
  } catch (err) {}
  console.log(`Cache MISS for user profile: ${userId}. Fetching MongoDB.`);
  const data = await fetchDbFn();
  if (data) {
    try { await redisClient.setex(cacheKey, 3600, JSON.stringify(data)); } catch (err) {}
  }
  return data;
}

async function getCachedQRAccessValidation(qrToken, fetchDbFn) {
  const cacheKey = `qr:validation:${qrToken}`;
  try {
    const cached = await redisClient.get(cacheKey);
    if (cached) {
      console.log(`Cache HIT for QR validation: ${qrToken}`);
      return JSON.parse(cached);
    }
  } catch (err) {}
  console.log(`Cache MISS for QR validation: ${qrToken}. Fetching MongoDB.`);
  const data = await fetchDbFn();
  if (data) {
    try { await redisClient.setex(cacheKey, 600, JSON.stringify(data)); } catch (err) {}
  }
  return data;
}

// Queue Publisher
async function publishEmailOTP(email, otp) {
  if (!rabbitChannel) throw new Error('RabbitMQ client is not connected.');
  const payload = { email, otp, timestamp: new Date().toISOString() };
  return rabbitChannel.sendToQueue(QUEUE_NAME, Buffer.from(JSON.stringify(payload)), { persistent: true });
}

// ============================================================================
// 4. MIDDLEWARES & PERMISSIONS
// ============================================================================
const ROLE_PERMISSIONS = Object.freeze({
  patient: Object.freeze(['read_own_records']),
  doctor: Object.freeze(['read_own_records', 'write_prescription', 'trigger_break_glass']),
  driver: Object.freeze(['read_own_records', 'read_emergency_location'])
});

async function authenticate(request, reply) {
  try {
    const token = request.cookies.token;
    if (!token) return reply.status(401).send({ error: 'Auth cookie missing.' });
    const decoded = await request.server.jwt.verify(token);
    request.user = { userId: decoded.userId, email: decoded.email, roles: decoded.roles };
  } catch (error) {
    return reply.status(401).send({ error: 'Auth failed: Invalid/expired token.' });
  }
}

function requirePermission(permission) {
  return async function(request, reply) {
    if (!request.user || !Array.isArray(request.user.roles)) {
      return reply.status(401).send({ error: 'Access Denied: Missing role information.' });
    }
    const userPermissions = new Set();
    request.user.roles.forEach(role => {
      const perms = ROLE_PERMISSIONS[role];
      if (perms) perms.forEach(p => userPermissions.add(p));
    });
    if (!userPermissions.has(permission)) {
      return reply.status(403).send({ error: 'Forbidden: Insufficient permissions.', requiredPermission: permission });
    }
  };
}

function getRateLimitConfig() {
  return {
    max: 100,
    timeWindow: 60 * 1000,
    redis: redisClient,
    keyGenerator: (req) => req.headers['x-forwarded-for'] || req.ip,
    errorResponseBuilder: (req, context) => ({
      statusCode: 429,
      error: 'Too Many Requests',
      message: `Abusive traffic blocked. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`
    })
  };
}

// ============================================================================
// 5. CONTROLLERS & PLUGINS
// ============================================================================

// Auth Controller Routes
async function authRoutes(fastify, options) {
  fastify.post('/register', async (req, reply) => {
    try {
      const { email, password, roles, basicInfo, staticLocation, patientProfile, doctorProfile, driverProfile } = req.body;
      if (await User.findOne({ email })) {
        return reply.status(400).send({ error: 'User already exists.' });
      }
      const passwordHash = hashPassword(password);
      const user = new User({ email, passwordHash, roles, basicInfo, staticLocation, patientProfile, doctorProfile, driverProfile });
      await user.save();

      const otp = crypto.randomInt(100000, 999999).toString();
      await publishEmailOTP(email, otp);

      return reply.status(201).send({ message: 'User registered. OTP dispatched to queue.', userId: user._id, email: user.email, roles: user.roles });
    } catch (e) {
      return reply.status(400).send({ error: e.message });
    }
  });

  fastify.post('/register-org', async (req, reply) => {
    try {
      const { orgType, email, password, orgDetails, location } = req.body;
      if (await Organization.findOne({ email })) {
        return reply.status(400).send({ error: 'Org already exists.' });
      }
      const passwordHash = hashPassword(password);
      const org = new Organization({ orgType, email, passwordHash, orgDetails, location });
      await org.save();
      return reply.status(201).send({ message: 'Organization registered.', organizationId: org._id, email: org.email, orgType: org.orgType });
    } catch (e) {
      return reply.status(400).send({ error: e.message });
    }
  });

  fastify.post('/login', async (req, reply) => {
    try {
      const { email, password } = req.body;
      const user = await User.findOne({ email });
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return reply.status(401).send({ error: 'Invalid email or password.' });
      }
      const token = req.server.jwt.sign({ userId: user._id.toString(), email: user.email, roles: user.roles });
      reply.setCookie('token', token, { path: '/', httpOnly: true, secure: true, sameSite: 'strict', maxAge: 86400 });
      return reply.status(200).send({ message: 'Login successful.', user: { userId: user._id, email: user.email, roles: user.roles, basicInfo: user.basicInfo } });
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });

  fastify.post('/logout', async (req, reply) => {
    reply.clearCookie('token', { path: '/', httpOnly: true, secure: true, sameSite: 'strict' });
    return reply.status(200).send({ message: 'Logged out successfully.' });
  });
}

// User Profile Routes
async function userRoutes(fastify, options) {
  fastify.addHook('preHandler', authenticate);

  fastify.get('/profile/:id', async (req, reply) => {
    try {
      const profile = await getCachedUserProfile(req.params.id, () => User.findById(req.params.id).lean());
      if (!profile) return reply.status(404).send({ error: 'User not found.' });
      return reply.status(200).send(profile);
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });

  fastify.get('/me', async (req, reply) => {
    try {
      const profile = await getCachedUserProfile(req.user.userId, () => User.findById(req.user.userId).lean());
      if (!profile) return reply.status(404).send({ error: 'Profile not found.' });
      return reply.status(200).send(profile);
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });

  fastify.get('/nearby', async (req, reply) => {
    try {
      const { longitude, latitude, maxDistance = 10000, role } = req.query;
      if (!longitude || !latitude) return reply.status(400).send({ error: 'longitude and latitude are required.' });
      const query = {
        'staticLocation.geo': {
          $near: {
            $geometry: { type: 'Point', coordinates: [parseFloat(longitude), parseFloat(latitude)] },
            $maxDistance: parseInt(maxDistance, 10)
          }
        }
      };
      if (role) query.roles = role;
      const users = await User.find(query).limit(50).lean();
      return reply.status(200).send({ count: users.length, users });
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });
}

// Consent Access Routes
async function accessRoutes(fastify, options) {
  fastify.addHook('preHandler', authenticate);

  fastify.post('/grant', async (req, reply) => {
    try {
      const { granteeId, permissions, expiresInMinutes = 60 } = req.body;
      const expiresAt = new Date(Date.now() + parseInt(expiresInMinutes, 10) * 60 * 1000);
      const grant = new AccessGrant({ granterId: req.user.userId, granteeId, permissions, expiresAt });
      await grant.save();
      return reply.status(201).send({ message: 'Access grant created.', grant });
    } catch (e) {
      return reply.status(400).send({ error: e.message });
    }
  });

  fastify.get('/grants', { preHandler: [requirePermission('read_own_records')] }, async (req, reply) => {
    try {
      const { limit = 10, next_cursor } = req.query;
      const query = { $or: [{ granterId: req.user.userId }, { granteeId: req.user.userId }] };
      const paginated = await paginate({ model: AccessGrant, query, limit, nextCursor: next_cursor, sortField: 'createdAt', sortOrder: -1 });
      return reply.status(200).send(paginated);
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });

  fastify.get('/qr-validate/:token', async (req, reply) => {
    try {
      const validation = await getCachedQRAccessValidation(req.params.token, async () => {
        const grant = await AccessGrant.findById(req.params.token).populate('granterId', 'email basicInfo').populate('granteeId', 'email basicInfo').lean();
        if (!grant) return null;
        return { isActive: grant.expiresAt > new Date(), grantId: grant._id.toString(), permissions: grant.permissions, expiresAt: grant.expiresAt, granter: grant.granterId, grantee: grant.granteeId };
      });
      if (!validation) return reply.status(404).send({ error: 'QR validation not found or expired.' });
      return reply.status(200).send(validation);
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });

  fastify.post('/break-glass', { preHandler: [requirePermission('trigger_break_glass')] }, async (req, reply) => {
    try {
      const { patientId, reason } = req.body;
      if (!patientId || !reason) return reply.status(400).send({ error: 'patientId and reason are required.' });
      console.warn(`[AUDIT] [BREAK-GLASS-OVERRIDE] Doctor "${req.user.userId}" bypassed consent for Patient "${patientId}". Reason: "${reason}".`);
      return reply.status(200).send({ message: 'Emergency Break-Glass bypass logged and activated.', overrideToken: { operator: req.user.userId, patientId, timestamp: new Date().toISOString(), status: 'AUDITED' } });
    } catch (e) {
      return reply.status(500).send({ error: e.message });
    }
  });
}

// ============================================================================
// 6. MAIN SERVER & BACKGROUND CONSUMER WORKER
// ============================================================================
const fastify = Fastify({
  logger: {
    level: 'info',
    serializers: { req(req) { return { method: req.method, url: req.url, remoteAddress: req.ip }; } }
  }
});

// Register Plugins
await fastify.register(fastifyCompress, { threshold: 1024, encodings: ['gzip', 'br'] });
await fastify.register(fastifyCookie, { secret: process.env.COOKIE_SECRET || 'cookie_signing_secret_32_characters_minimum' });
await fastify.register(fastifyJwt, { secret: process.env.JWT_SECRET || 'jwt_signing_secret_32_characters_minimum' });

// Register Swagger Documentation plugins
await fastify.register(fastifySwagger, {
  swagger: {
    info: {
      title: 'ArogyaX API Documentation',
      description: 'Swagger API documentation for the ArogyaX High-Availability Healthcare Ecosystem',
      version: '1.0.0'
    },
    schemes: ['http'],
    consumes: ['application/json'],
    produces: ['application/json']
  }
});

await fastify.register(fastifySwaggerUi, {
  routePrefix: '/documentation',
  uiConfig: {
    docExpansion: 'list',
    deepLinking: false
  },
  staticCSP: true,
  transformStaticCSP: (header) => header
});

// Health check Route
fastify.get('/health', async () => ({ status: 'healthy', timestamp: new Date().toISOString() }));

// Startup Script
const start = async () => {
  try {
    // 1. Database & Cache Init
    await connectDB();
    await initRedis();
    
    // 2. Rate Limiting Registration (needs redisClient initialized)
    await fastify.register(fastifyRateLimit, getRateLimitConfig());

    // 3. Queue Init
    await connectRabbitMQ();

    // 4. Background OTP Consumer Registration
    console.log(`[Background Worker] Initializing OTP consumer loop on queue "${QUEUE_NAME}"...`);
    await rabbitChannel.prefetch(5);
    rabbitChannel.consume(QUEUE_NAME, (msg) => {
      if (msg !== null) {
        try {
          const payload = JSON.parse(msg.content.toString());
          console.log(`\n[OTP worker log] ------------------------------------------------`);
          console.log(`[OTP worker log] DISPATCHING REGISTRATION OTP CODE:`);
          console.log(`[OTP worker log]   - Email:      ${payload.email}`);
          console.log(`[OTP worker log]   - OTP code:   ${payload.otp}`);
          console.log(`[OTP worker log]   - Created At: ${payload.timestamp}`);
          console.log(`[OTP worker log]   - Status:     [SIMULATED DISPATCH SUCCESSFUL]`);
          console.log(`[OTP worker log] ------------------------------------------------`);
          rabbitChannel.ack(msg);
        } catch (err) {
          console.error('[OTP Worker Error]', err.message);
          rabbitChannel.nack(msg, false, false);
        }
      }
    });

    // 5. Register prefix-based routers
    await fastify.register(authRoutes, { prefix: '/api/auth' });
    await fastify.register(userRoutes, { prefix: '/api/users' });
    await fastify.register(accessRoutes, { prefix: '/api/access' });

    // 6. Listen
    const port = parseInt(process.env.PORT || '3001', 10);
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`[ArogyaX Server] Clustered instance running on port ${port}`);
    console.log(`[ArogyaX Server] Swagger UI active at http://localhost:${port}/documentation`);

  } catch (error) {
    fastify.log.error(error);
    process.exit(1);
  }
};

// Graceful Shutdown
const handleExit = async () => {
  console.log('\nShutting down ArogyaX Service Instance...');
  try {
    await fastify.close();
    if (rabbitChannel) await rabbitChannel.close();
    if (rabbitConnection) await rabbitConnection.close();
    if (redisClient) await redisClient.quit();
    await mongoose.disconnect();
    console.log('Teardown complete. Exiting.');
    process.exit(0);
  } catch (e) {
    console.error('Error during teardown:', e.message);
    process.exit(1);
  }
};

process.on('SIGINT', handleExit);
process.on('SIGTERM', handleExit);

start();
