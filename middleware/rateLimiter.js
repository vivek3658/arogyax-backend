import { getRedisClient } from '../config/db.js';

/**
 * Returns configuration object for `@fastify/rate-limit` backed by our Redis client.
 */
export function getRateLimitConfig() {
  const redisInstance = getRedisClient();
  
  return {
    max: 100,              // limit each IP to 100 requests per windowMs
    timeWindow: 60 * 1000, // 1 minute window (in milliseconds)
    redis: redisInstance,  // ioredis client
    keyGenerator: (request) => {
      // Use proxy header or fallback to request IP
      return request.headers['x-forwarded-for'] || request.ip;
    },
    errorResponseBuilder: (request, context) => {
      return {
        statusCode: 429,
        error: 'Too Many Requests',
        message: `Abusive traffic detected. Rate limit exceeded. Try again in ${Math.ceil(context.ttl / 1000)} seconds.`
      };
    }
  };
}
