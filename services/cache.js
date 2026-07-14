import { getRedisClient } from '../config/db.js';

const USER_PROFILE_TTL = 3600; // 1 hour in seconds
const QR_VALIDATION_TTL = 600;  // 10 minutes in seconds

/**
 * Cache-aside implementation for User Profiles
 */
export async function getCachedUserProfile(userId, fetchFromDbFn) {
  const redis = getRedisClient();
  const cacheKey = `user:profile:${userId}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      console.log(`Cache HIT for user profile: ${userId}`);
      return JSON.parse(cachedData);
    }
  } catch (error) {
    console.error(`Redis error fetching user profile cache:`, error.message);
  }

  // Cache miss
  console.log(`Cache MISS for user profile: ${userId}. Fetching from MongoDB.`);
  const profile = await fetchFromDbFn();
  if (profile) {
    try {
      await redis.setex(cacheKey, USER_PROFILE_TTL, JSON.stringify(profile));
    } catch (error) {
      console.error(`Redis error setting user profile cache:`, error.message);
    }
  }
  return profile;
}

/**
 * Cache-aside implementation for QR access validations
 */
export async function getCachedQRAccessValidation(qrToken, fetchFromDbFn) {
  const redis = getRedisClient();
  const cacheKey = `qr:validation:${qrToken}`;

  try {
    const cachedData = await redis.get(cacheKey);
    if (cachedData) {
      console.log(`Cache HIT for QR validation token: ${qrToken}`);
      return JSON.parse(cachedData);
    }
  } catch (error) {
    console.error(`Redis error fetching QR validation cache:`, error.message);
  }

  // Cache miss
  console.log(`Cache MISS for QR validation token: ${qrToken}. Fetching from MongoDB.`);
  const validation = await fetchFromDbFn();
  if (validation) {
    try {
      await redis.setex(cacheKey, QR_VALIDATION_TTL, JSON.stringify(validation));
    } catch (error) {
      console.error(`Redis error setting QR validation cache:`, error.message);
    }
  }
  return validation;
}

/**
 * Invalidation utilities
 */
export async function invalidateUserProfileCache(userId) {
  const redis = getRedisClient();
  const cacheKey = `user:profile:${userId}`;
  await redis.del(cacheKey);
}

export async function invalidateQRAccessValidationCache(qrToken) {
  const redis = getRedisClient();
  const cacheKey = `qr:validation:${qrToken}`;
  await redis.del(cacheKey);
}
