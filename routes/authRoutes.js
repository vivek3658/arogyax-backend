import { registerUser, registerOrganization, login, logout } from '../controllers/authController.js';

/**
 * Fastify plugin for authentication routes.
 */
export default async function authRoutes(fastify, options) {
  fastify.post('/register', registerUser);
  fastify.post('/register-org', registerOrganization);
  fastify.post('/login', login);
  fastify.post('/logout', logout);
}
