import mongoose from 'mongoose';
import Redis from 'ioredis';
import dotenv from 'dotenv';
import net from 'net';

dotenv.config();

const mongoUri = process.env.MONGODB_URI || 'mongodb://127.0.0.1:27017/arogyax';
const redisUri = process.env.REDIS_URI || 'redis://127.0.0.1:6379';

let redisClient = null;

/**
 * TCP pre-flight connection check to see if a service is online.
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
 * High-fidelity In-Memory Redis client mock that emulates standard commands
 * and supports custom command definition (like @fastify/rate-limit's Lua script commands).
 */
class MockRedis {
  constructor() {
    this.store = new Map();
    console.log('[Mock Redis Client] Active in-memory storage with script support.');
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
    console.log('[Mock Redis Client] In-memory storage cleared.');
    return 'OK';
  }

  on(event, callback) {
    if (event === 'connect') {
      setTimeout(callback, 10);
    }
  }

  /**
   * Mock defineCommand for third-party libraries (e.g. @fastify/rate-limit)
   */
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

export async function connectDB() {
  try {
    // Optimized connection pooling for 2k+ RPS scaling
    await mongoose.connect(mongoUri, {
      maxPoolSize: 100,
      minPoolSize: 10,
      socketTimeoutMS: 30000,
      serverSelectionTimeoutMS: 5000
    });
    console.log('MongoDB connected successfully (Pool: 100).');
  } catch (error) {
    console.error('MongoDB connection failed:', error.message);
    throw error;
  }
}

export async function initRedis() {
  if (redisClient) return redisClient;

  let host = '127.0.0.1';
  let port = 6379;
  
  try {
    const url = new URL(redisUri);
    host = url.hostname || '127.0.0.1';
    port = url.port ? parseInt(url.port, 10) : 6379;
  } catch (e) {
    const match = redisUri.match(/redis:\/\/([^:]+):(\d+)/);
    if (match) {
      host = match[1];
      port = parseInt(match[2], 10);
    }
  }

  const isOnline = await checkPortOpen(port, host);
  
  if (isOnline) {
    redisClient = new Redis(redisUri, {
      maxRetriesPerRequest: null,
      showFriendlyErrorStack: true
    });
    
    redisClient.on('connect', () => {
      console.log('Redis connected successfully.');
    });
    
    redisClient.on('error', (err) => {
      console.error('[Redis Client Error]', err.message);
    });
  } else {
    console.warn(`[Redis Alert] Redis server not detected at ${host}:${port}. Using Mock Redis client.`);
    redisClient = new MockRedis();
  }

  return redisClient;
}

export function getRedisClient() {
  if (!redisClient) {
    throw new Error('Redis client not initialized. Call initRedis() first.');
  }
  return redisClient;
}

export async function closeConnections() {
  if (redisClient) {
    await redisClient.quit();
    redisClient = null;
  }
  await mongoose.disconnect();
  console.log('Database connections closed.');
}
