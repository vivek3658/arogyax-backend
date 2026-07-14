import { getRedisClient } from '../config/db.js';

// Immutable internal JavaScript object mapping roles to explicit permissions
export const ROLE_PERMISSIONS = Object.freeze({
  patient: Object.freeze(['read_own_records']),
  doctor: Object.freeze(['read_own_records', 'write_prescription', 'trigger_break_glass']),
  driver: Object.freeze(['read_own_records', 'read_emergency_location'])
});

/**
 * Authentication preHandler hook to verify the HttpOnly JWT token cookie.
 */
export async function authenticate(request, reply) {
  try {
    const token = request.cookies.token;
    if (!token) {
      return reply.status(401).send({ error: 'Authentication token cookie missing.' });
    }

    // Verify token using fastify-jwt instance attached to the server
    const decoded = await request.server.jwt.verify(token);
    request.user = {
      userId: decoded.userId,
      email: decoded.email,
      roles: decoded.roles
    };
  } catch (error) {
    return reply.status(401).send({ error: 'Authentication failed: Invalid or expired token.' });
  }
}

/**
 * Authorization preHandler hook creator for matching role permissions.
 */
export function requirePermission(requiredPermission) {
  return async function(request, reply) {
    if (!request.user || !Array.isArray(request.user.roles)) {
      return reply.status(401).send({ error: 'Access Denied: Missing role information.' });
    }

    const userRoles = request.user.roles;
    
    // Accumulate all permissions from user's active roles
    const userPermissions = new Set();
    for (const role of userRoles) {
      const permissions = ROLE_PERMISSIONS[role];
      if (permissions) {
        permissions.forEach(p => userPermissions.add(p));
      }
    }

    if (!userPermissions.has(requiredPermission)) {
      return reply.status(403).send({
        error: 'Forbidden: Insufficient permissions to access this resource.',
        requiredPermission
      });
    }
  };
}
