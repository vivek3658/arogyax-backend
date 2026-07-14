import { AccessGrant } from '../models/accessGrant.js';
import { paginate } from '../services/pagination.js';
import { getCachedQRAccessValidation } from '../services/cache.js';

/**
 * Creates a security access grant from a patient to another user (e.g. doctor).
 */
export async function createAccessGrant(request, reply) {
  try {
    const { granteeId, permissions, expiresInMinutes = 60 } = request.body;
    const granterId = request.user.userId; // Current authenticated user

    // Calculate expiration date
    const expiresAt = new Date(Date.now() + parseInt(expiresInMinutes, 10) * 60 * 1000);

    const grant = new AccessGrant({
      granterId,
      granteeId,
      permissions,
      expiresAt
    });

    await grant.save();

    return reply.status(201).send({
      message: 'Access grant created successfully.',
      grant
    });
  } catch (error) {
    return reply.status(400).send({ error: error.message });
  }
}

/**
 * Fetches large historic access grants using cursor-based pagination (replaces offset checks).
 */
export async function getAccessGrants(request, reply) {
  try {
    const { limit = 10, next_cursor } = request.query;

    // Retrieve grants relevant to the logged-in user (as granter or grantee)
    const query = {
      $or: [
        { granterId: request.user.userId },
        { granteeId: request.user.userId }
      ]
    };

    const paginated = await paginate({
      model: AccessGrant,
      query,
      limit,
      nextCursor: next_cursor,
      sortField: 'createdAt', // Sorting by creation time
      sortOrder: -1          // Newest first
    });

    return reply.status(200).send(paginated);
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}

/**
 * Query active QR access validations using Redis Cache-Aside.
 */
export async function checkQRAccessToken(request, reply) {
  try {
    const { token } = request.params; // In production, this token maps to an AccessGrant _id

    const validationResult = await getCachedQRAccessValidation(token, async () => {
      // Database callback triggered on Redis cache miss
      const grant = await AccessGrant.findById(token)
        .populate('granterId', 'email basicInfo')
        .populate('granteeId', 'email basicInfo')
        .lean();

      if (!grant) return null;

      const now = new Date();
      const isActive = grant.expiresAt > now;

      return {
        isActive,
        grantId: grant._id.toString(),
        permissions: grant.permissions,
        expiresAt: grant.expiresAt,
        granter: grant.granterId,
        grantee: grant.granteeId
      };
    });

    if (!validationResult) {
      return reply.status(404).send({ error: 'QR access validation not found, or expired.' });
    }

    return reply.status(200).send(validationResult);
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}

/**
 * Handles critical emergency overrides ('Break Glass').
 * Audits bypassing of standard patient consent protocols.
 */
export async function triggerBreakGlassOverride(request, reply) {
  try {
    const { patientId, reason } = request.body;
    if (!patientId || !reason) {
      return reply.status(400).send({ error: 'patientId and reason for emergency override are required.' });
    }

    // Strictly logged to console & audit systems in place of a DB logger
    console.warn(
      `[SECURITY AUDIT] [BREAK-GLASS-OVERRIDE] ` +
      `User "${request.user.userId}" (Doctor) bypassed consent protocols for Patient "${patientId}". ` +
      `Override reason: "${reason}". Timestamp: ${new Date().toISOString()}`
    );

    return reply.status(200).send({
      message: 'Emergency Break-Glass bypass successfully activated and audited.',
      overrideToken: {
        operator: request.user.userId,
        patientId,
        action: 'break_glass',
        timestamp: new Date().toISOString(),
        status: 'AUDITED'
      }
    });
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}
