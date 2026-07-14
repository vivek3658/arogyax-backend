import { getCachedUserProfile } from '../services/cache.js';
import { User } from '../models/user.js';

/**
 * Retrieves a user profile by ID using the Cache-Aside pattern.
 */
export async function getUserProfileById(request, reply) {
  try {
    const userId = request.params.id;

    const profile = await getCachedUserProfile(userId, async () => {
      // DB query callback on cache miss
      return await User.findById(userId).lean();
    });

    if (!profile) {
      return reply.status(404).send({ error: 'User not found.' });
    }

    return reply.status(200).send(profile);
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}

/**
 * Retrieves the currently logged-in user profile using Cache-Aside.
 */
export async function getMyProfile(request, reply) {
  try {
    const userId = request.user.userId;

    const profile = await getCachedUserProfile(userId, async () => {
      return await User.findById(userId).lean();
    });

    if (!profile) {
      return reply.status(404).send({ error: 'Profile not found.' });
    }

    return reply.status(200).send(profile);
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}

/**
 * Performs a geospatial search to find nearby users (e.g. finding emergency drivers or doctors).
 */
export async function findNearbyUsers(request, reply) {
  try {
    const { longitude, latitude, maxDistance = 10000, role } = request.query;

    if (!longitude || !latitude) {
      return reply.status(400).send({ error: 'longitude and latitude query parameters are required.' });
    }

    const query = {
      'staticLocation.geo': {
        $near: {
          $geometry: {
            type: 'Point',
            coordinates: [parseFloat(longitude), parseFloat(latitude)]
          },
          $maxDistance: parseInt(maxDistance, 10) // distance in meters
        }
      }
    };

    // Filter by role if specified (e.g., driver, doctor)
    if (role) {
      query.roles = role;
    }

    const users = await User.find(query).limit(50).lean();
    
    return reply.status(200).send({
      coordinates: [parseFloat(longitude), parseFloat(latitude)],
      maxDistanceMeters: parseInt(maxDistance, 10),
      count: users.length,
      users
    });
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}
