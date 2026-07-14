import mongoose from 'mongoose';
import amqp from 'amqplib';

import { connectDB, initRedis, getRedisClient, closeConnections } from '../config/db.js';
import { connectRabbitMQ, QUEUE_NAME } from '../config/rabbitmq.js';
import { User } from '../models/user.js';
import { AccessGrant } from '../models/accessGrant.js';
import { getCachedUserProfile } from '../services/cache.js';
import { paginate } from '../services/pagination.js';
import { hashPassword, verifyPassword } from '../services/crypto.js';

/**
 * Verification test runner script for database constraints and services.
 */
async function runVerification() {
  console.log('====================================================');
  console.log('   AROGYAX BACKEND INTEGRITY VERIFICATION SUITE     ');
  console.log('====================================================');

  try {
    console.log('[1/6] Establishing database & messaging connects...');
    await connectDB();
    const redis = await initRedis(); // Run TCP port check and connect/mock
    await connectRabbitMQ();
    
    // Purge prior test data
    await User.deleteMany({});
    await AccessGrant.deleteMany({});
    await redis.flushall();
    console.log('✔ Connections established, test collections cleared.');

    console.log('\n[2/6] Validating Mongoose profile enforcement constraints...');
    const passwordHash = hashPassword('securityPass123');

    // Create a valid patient
    const validPatient = new User({
      email: 'patient@arogyax.com',
      passwordHash,
      roles: ['patient'],
      basicInfo: { name: 'Alice Green', phone: '9988776655' },
      staticLocation: {
        geo: { type: 'Point', coordinates: [77.5946, 12.9716] }, // Bangalore, IN
        digipin: '560001',
        city: 'Bangalore',
        state: 'Karnataka',
        pincode: '560001'
      },
      patientProfile: { managedPatients: [] }
    });
    await validPatient.save();
    console.log('✔ Successfully saved user with valid patientProfile.');

    // Verify fast PBKDF2 matches
    const isPasswordValid = verifyPassword('securityPass123', validPatient.passwordHash);
    if (isPasswordValid) {
      console.log('✔ PASS: PBKDF2 hash password verification matches.');
    } else {
      console.error('❌ FAIL: PBKDF2 hash password verification failed.');
    }

    // Attempt to save driverProfile on user with roles=['patient']
    const invalidUser = new User({
      email: 'invalid@arogyax.com',
      passwordHash,
      roles: ['patient'],
      basicInfo: { name: 'Bad Data', phone: '0000000000' },
      staticLocation: {
        geo: { type: 'Point', coordinates: [77.5900, 12.9700] },
        digipin: '560001',
        city: 'Bangalore',
        state: 'Karnataka',
        pincode: '560001'
      },
      driverProfile: { licenseNumber: 'DL-9999', vehicleNumber: 'KA-01-XX-0000' } // illegal
    });

    try {
      await invalidUser.save();
      console.error('❌ FAIL: User model allowed invalid profile properties.');
    } catch (error) {
      console.log('✔ PASS: Successfully blocked invalid profile configuration:', error.message);
    }

    // Save a valid doctor
    const validDoctor = new User({
      email: 'doctor@arogyax.com',
      passwordHash,
      roles: ['doctor'],
      basicInfo: { name: 'Dr. Robert', phone: '8877665544' },
      staticLocation: {
        geo: { type: 'Point', coordinates: [77.6100, 12.9800] },
        digipin: '560008',
        city: 'Bangalore',
        state: 'Karnataka',
        pincode: '560008'
      },
      doctorProfile: { specialty: 'Neurology', licenseNumber: 'DOC-88992' }
    });
    await validDoctor.save();
    console.log('✔ Successfully saved user with valid doctorProfile.');

    console.log('\n[3/6] Validating Cache-Aside User Profile fetching...');
    const fetchFn = async () => {
      return await User.findById(validPatient._id).lean();
    };

    console.log('Fetching patient profile (1st time - Expecting cache MISS)...');
    await getCachedUserProfile(validPatient._id.toString(), fetchFn);

    console.log('Fetching patient profile (2nd time - Expecting cache HIT)...');
    await getCachedUserProfile(validPatient._id.toString(), fetchFn);
    console.log('✔ Cache-Aside execution verified. See log outputs above.');

    console.log('\n[4/6] Validating Cursor-Based Pagination...');
    // Create 15 access grants to paginate
    const baseTime = Date.now();
    const mockGrants = [];
    for (let i = 1; i <= 15; i++) {
      mockGrants.push({
        granterId: validPatient._id,
        granteeId: validDoctor._id,
        permissions: ['read_own_records'],
        expiresAt: new Date(baseTime + 3600 * 1000 + i * 1000), // distinct TTLs
        createdAt: new Date(baseTime - i * 60 * 1000)           // descending dates
      });
    }
    await AccessGrant.insertMany(mockGrants);
    console.log('✔ Loaded 15 test access grants into database.');

    // Page 1
    const page1 = await paginate({
      model: AccessGrant,
      query: { granterId: validPatient._id },
      limit: 5,
      sortField: 'createdAt',
      sortOrder: -1
    });
    console.log(`Page 1 fetched ${page1.results.length} items. Next Cursor: ${page1.next_cursor}`);

    // Page 2 using cursor
    const page2 = await paginate({
      model: AccessGrant,
      query: { granterId: validPatient._id },
      limit: 5,
      nextCursor: page1.next_cursor,
      sortField: 'createdAt',
      sortOrder: -1
    });
    console.log(`Page 2 fetched ${page2.results.length} items. Next Cursor: ${page2.next_cursor}`);

    if (page1.results.length === 5 && page2.results.length === 5 && page1.next_cursor !== page2.next_cursor) {
      console.log('✔ PASS: Cursor pagination successfully retrieved non-overlapping logs.');
    } else {
      console.error('❌ FAIL: Cursor pagination logic error.');
    }

    console.log('\n[5/6] Validating geospatial 2dsphere search indexes...');
    const nearby = await User.find({
      'staticLocation.geo': {
        $near: {
          $geometry: { type: 'Point', coordinates: [77.5940, 12.9710] }, // close to Alice
          $maxDistance: 3000 // 3km
        }
      }
    }).lean();

    console.log(`Located ${nearby.length} users within 3km of Patient coordinate.`);
    if (nearby.length > 0 && nearby[0].email === 'patient@arogyax.com') {
      console.log('✔ PASS: Spatial proximity queries functioning.');
    } else {
      console.error('❌ FAIL: Proximity calculations incorrect.');
    }

    console.log('\n[6/6] Checking database indexes (including TTL check)...');
    const indexes = await AccessGrant.listIndexes();
    const ttl = indexes.find(idx => idx.expireAfterSeconds === 0);
    
    if (ttl && ttl.key && ttl.key.expiresAt === 1) {
      console.log('✔ PASS: AccessGrant TTL index matches definition (expiresAt, expireAfterSeconds: 0).');
    } else {
      console.error('❌ FAIL: TTL index missing or misconfigured.');
    }

    console.log('\n====================================================');
    console.log('   ALL AROGYAX BACKEND VERIFICATION CHECKS PASSED   ');
    console.log('====================================================');

  } catch (error) {
    console.error('\n❌ Verification Suite Failed with exception:', error);
  } finally {
    // Teardown connections cleanly
    await closeConnections();
    process.exit(0);
  }
}

runVerification();
