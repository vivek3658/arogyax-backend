import crypto from 'crypto';
import { User } from '../models/user.js';
import { Organization } from '../models/organization.js';
import { publishEmailOTP } from '../services/queue.js';
import { hashPassword, verifyPassword } from '../services/crypto.js';

/**
 * Handle Patient/Doctor/Driver registration.
 */
export async function registerUser(request, reply) {
  try {
    const {
      email,
      password,
      roles,
      basicInfo,
      staticLocation,
      patientProfile,
      doctorProfile,
      driverProfile
    } = request.body;

    // Check if user already exists
    const existingUser = await User.findOne({ email });
    if (existingUser) {
      return reply.status(400).send({ error: 'User with this email already exists.' });
    }

    // Hash the password using fast, secure PBKDF2-HMAC-SHA512
    const passwordHash = hashPassword(password);

    // Construct user object
    const user = new User({
      email,
      passwordHash,
      roles,
      basicInfo,
      staticLocation,
      patientProfile,
      doctorProfile,
      driverProfile
    });

    // Save to DB (triggers pre-save hooks and Mongoose validators)
    await user.save();

    // Generate a secure 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();

    // Publish user email and OTP to the RabbitMQ queue
    await publishEmailOTP(email, otp);

    return reply.status(201).send({
      message: 'Registration successful. OTP verification dispatched to background queue.',
      userId: user._id,
      email: user.email,
      roles: user.roles
    });
  } catch (error) {
    return reply.status(400).send({ error: error.message });
  }
}

/**
 * Handle Organization registration.
 */
export async function registerOrganization(request, reply) {
  try {
    const { orgType, email, password, orgDetails, location } = request.body;

    const existingOrg = await Organization.findOne({ email });
    if (existingOrg) {
      return reply.status(400).send({ error: 'Organization with this email already exists.' });
    }

    // Hash the password using fast, secure PBKDF2-HMAC-SHA512
    const passwordHash = hashPassword(password);

    const organization = new Organization({
      orgType,
      email,
      passwordHash,
      orgDetails,
      location
    });

    await organization.save();

    return reply.status(201).send({
      message: 'Organization registered successfully.',
      organizationId: organization._id,
      email: organization.email,
      orgType: organization.orgType
    });
  } catch (error) {
    return reply.status(400).send({ error: error.message });
  }
}

/**
 * User login: authenticates password, signs state in JWT, sets Cookie.
 */
export async function login(request, reply) {
  try {
    const { email, password } = request.body;

    const user = await User.findOne({ email });
    if (!user) {
      return reply.status(401).send({ error: 'Invalid email or password.' });
    }

    // Verify fast PBKDF2-HMAC-SHA512 password hash
    const isMatch = verifyPassword(password, user.passwordHash);
    if (!isMatch) {
      return reply.status(401).send({ error: 'Invalid email or password.' });
    }

    // Build jwt payload with: userId, email, active roles
    const payload = {
      userId: user._id.toString(),
      email: user.email,
      roles: user.roles
    };

    const token = request.server.jwt.sign(payload);

    // Set inside an HttpOnly, Secure, SameSite=Strict cookie named 'token'
    reply.setCookie('token', token, {
      path: '/',
      httpOnly: true,
      secure: true, // Always true to enforce Secure flag
      sameSite: 'strict',
      maxAge: 3600 * 24 // 24 hours
    });

    return reply.status(200).send({
      message: 'Authentication successful.',
      user: {
        userId: user._id,
        email: user.email,
        roles: user.roles,
        basicInfo: user.basicInfo
      }
    });
  } catch (error) {
    return reply.status(500).send({ error: error.message });
  }
}

/**
 * Logout: clears the cookie token.
 */
export async function logout(request, reply) {
  reply.clearCookie('token', {
    path: '/',
    httpOnly: true,
    secure: true,
    sameSite: 'strict'
  });
  return reply.status(200).send({ message: 'Logged out successfully.' });
}
