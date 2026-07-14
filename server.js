import Fastify from 'fastify';
import fastifyCompress from '@fastify/compress';
import fastifyCookie from '@fastify/cookie';
import fastifyJwt from '@fastify/jwt';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifySwagger from '@fastify/swagger';
import fastifySwaggerUi from '@fastify/swagger-ui';
import dotenv from 'dotenv';

import { connectDB, initRedis, getRedisClient, closeConnections } from './config/db.js';
import { connectRabbitMQ, closeRabbitMQ } from './config/rabbitmq.js';
import { getRateLimitConfig } from './middleware/rateLimiter.js';

import authRoutes from './routes/authRoutes.js';
import userRoutes from './routes/userRoutes.js';
import accessRoutes from './routes/accessRoutes.js';

dotenv.config();

const fastify = Fastify({
  logger: {
    level: 'info',
    serializers: {
      req(request) {
        return {
          method: request.method,
          url: request.url,
          hostname: request.hostname,
          remoteAddress: request.ip
        };
      }
    }
  }
});

// Configure compression: Gzip and Brotli for responses exceeding 1024 bytes
await fastify.register(fastifyCompress, {
  threshold: 1024,
  encodings: ['gzip', 'br']
});

// Configure signed cookies support
await fastify.register(fastifyCookie, {
  secret: process.env.COOKIE_SECRET || 'cookie_secret_key_at_least_32_characters_long'
});

// Configure stateless JWT token parsing
await fastify.register(fastifyJwt, {
  secret: process.env.JWT_SECRET || 'jwt_secret_key_at_least_32_characters_long'
});

// Configure Swagger Documentation plugins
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

// Configure Database Connections
await connectDB();
const redisClient = await initRedis(); // Run TCP port check and connect/mock

// Configure Redis-backed rate limiting
await fastify.register(fastifyRateLimit, getRateLimitConfig());

// Connect RabbitMQ
await connectRabbitMQ();

// Register modular application routes
await fastify.register(authRoutes, { prefix: '/api/auth' });
await fastify.register(userRoutes, { prefix: '/api/users' });
await fastify.register(accessRoutes, { prefix: '/api/access' });

// Health check endpoint (for Nginx load balancer)
fastify.get('/health', async (request, reply) => {
  return { status: 'healthy', timestamp: new Date().toISOString() };
});

// Start the server
const start = async () => {
  const port = parseInt(process.env.PORT || '3001', 10);
  try {
    await fastify.listen({ port, host: '0.0.0.0' });
    console.log(`[Fastify Instance] Server running on port ${port}`);
    console.log(`[Fastify Instance] Swagger documentation active at http://localhost:${port}/documentation`);
  } catch (error) {
    fastify.log.error(error);
    process.exit(1);
  }
};

// Graceful shutdown logic
const handleExit = async () => {
  console.log('\nShutting down Fastify server...');
  try {
    await fastify.close();
    await closeRabbitMQ();
    await closeConnections();
    console.log('Server and backend connections closed successfully.');
    process.exit(0);
  } catch (error) {
    console.error('Error during server teardown:', error.message);
    process.exit(1);
  }
};

process.on('SIGINT', handleExit);
process.on('SIGTERM', handleExit);

start();
