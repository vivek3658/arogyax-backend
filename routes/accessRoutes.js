import {
  createAccessGrant,
  getAccessGrants,
  checkQRAccessToken,
  triggerBreakGlassOverride
} from '../controllers/accessController.js';
import { authenticate, requirePermission } from '../middleware/auth.js';

/**
 * Fastify plugin for managing access grants and audit override operations.
 */
export default async function accessRoutes(fastify, options) {
  // Enforce JWT cookie authentication on all access operations
  fastify.addHook('preHandler', authenticate);

  // Create an access grant from a patient to another user
  fastify.post('/grant', createAccessGrant);

  // Retrieve access grant list using cursor-based pagination (requires 'read_own_records')
  fastify.get('/grants', {
    preHandler: [requirePermission('read_own_records')]
  }, getAccessGrants);

  // Query validation details using a QR token (uses cache-aside)
  fastify.get('/qr-validate/:token', checkQRAccessToken);

  // Override patient consent in emergencies (requires 'trigger_break_glass')
  fastify.post('/break-glass', {
    preHandler: [requirePermission('trigger_break_glass')]
  }, triggerBreakGlassOverride);
}
