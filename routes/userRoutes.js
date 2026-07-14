import { getUserProfileById, getMyProfile, findNearbyUsers } from '../controllers/userController.js';
import { authenticate } from '../middleware/auth.js';

/**
 * Fastify plugin for user and profile query routes.
 */
export default async function userRoutes(fastify, options) {
  // Apply authentication hook to all user routes in this group
  fastify.addHook('preHandler', authenticate);

  // Retrieve user by ID using cache-aside
  fastify.get('/profile/:id', getUserProfileById);
  
  // Retrieve own profile
  fastify.get('/me', getMyProfile);

  // Geospatial search: find nearby users (like drivers or doctors)
  fastify.get('/nearby', findNearbyUsers);
}
