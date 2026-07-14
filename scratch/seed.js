import mongoose from 'mongoose';

import { User } from '../models/user.js';
import { Organization } from '../models/organization.js';
import { connectDB, closeConnections } from '../config/db.js';
import { hashPassword } from '../services/crypto.js';

/**
 * Mongoose Seeder: Populates ArogyaX database with high-performance PBKDF2 hashes:
 * - 100 Doctor profiles
 * - 50 Driver profiles
 * - 20 Clinic organizations
 * - 20 Hospital organizations
 * - 1000 Patient profiles with varying managed patient family links (1 to 5 members)
 */
async function seedData() {
  console.log('====================================================');
  console.log('        AROGYAX DATABASE DEMO SEED ENGINE          ');
  console.log('====================================================');

  try {
    await connectDB();

    // Clear collections before seeding
    await User.deleteMany({});
    await Organization.deleteMany({});
    console.log('✔ Existing user and organization collections cleared.');

    // Pre-calculate hash
    console.log('Generating secure credential hash template (PBKDF2-SHA512)...');
    const passwordHash = hashPassword('password123');
    console.log('✔ Password hash template cached.');

    // 1. Seed 100 Doctors
    console.log('Constructing 100 doctor records...');
    const doctors = [];
    for (let i = 1; i <= 100; i++) {
      doctors.push({
        email: `doctor${i}@arogyax.com`,
        passwordHash,
        roles: ['doctor'],
        basicInfo: { name: `Dr. Robert ${i}`, phone: `9888123${String(i).padStart(3, '0')}` },
        staticLocation: {
          geo: {
            type: 'Point',
            coordinates: [77.59 + (Math.random() * 0.1 - 0.05), 12.97 + (Math.random() * 0.1 - 0.05)]
          },
          digipin: `DOCPIN-${100000 + i}`,
          city: 'Bangalore',
          state: 'Karnataka',
          pincode: '560001'
        },
        doctorProfile: {
          specialty: i % 2 === 0 ? 'Cardiology' : 'Pediatrics',
          licenseNumber: `DOC-LIC-${1000 + i}`
        }
      });
    }
    const doctorDocs = await User.insertMany(doctors);
    console.log(`✔ Successfully inserted ${doctorDocs.length} doctor profiles.`);

    // 2. Seed 50 Drivers
    console.log('Constructing 50 paramedic driver records...');
    const drivers = [];
    for (let i = 1; i <= 50; i++) {
      drivers.push({
        email: `driver${i}@arogyax.com`,
        passwordHash,
        roles: ['driver'],
        basicInfo: { name: `Ambulance Driver ${i}`, phone: `9777123${String(i).padStart(3, '0')}` },
        staticLocation: {
          geo: {
            type: 'Point',
            coordinates: [77.59 + (Math.random() * 0.1 - 0.05), 12.97 + (Math.random() * 0.1 - 0.05)]
          },
          digipin: `DRVPIN-${200000 + i}`,
          city: 'Bangalore',
          state: 'Karnataka',
          pincode: '560002'
        },
        driverProfile: {
          licenseNumber: `DRV-LIC-${2000 + i}`,
          vehicleNumber: `KA-03-AMB-${String(i).padStart(3, '0')}`
        }
      });
    }
    const driverDocs = await User.insertMany(drivers);
    console.log(`✔ Successfully inserted ${driverDocs.length} paramedic driver profiles.`);

    // 3. Seed 20 Clinics and 20 Hospitals
    console.log('Constructing 20 clinic & 20 hospital organizations...');
    const organizations = [];
    for (let i = 1; i <= 20; i++) {
      organizations.push({
        orgType: 'clinic',
        email: `clinic${i}@arogyax.com`,
        passwordHash,
        orgDetails: { name: `ArogyaX Family Clinic ${i}`, phone: `9111444${String(i).padStart(3, '0')}`, address: `Sector ${i}, HSR, Bangalore` },
        location: { geo: { type: 'Point', coordinates: [77.59 + (Math.random() * 0.1 - 0.05), 12.97 + (Math.random() * 0.1 - 0.05)] } }
      });
      organizations.push({
        orgType: 'hospital',
        email: `hospital${i}@arogyax.com`,
        passwordHash,
        orgDetails: { name: `ArogyaX SuperSpeciality Hospital ${i}`, phone: `9111555${String(i).padStart(3, '0')}`, address: `Ring Road ${i}, Bangalore` },
        location: { geo: { type: 'Point', coordinates: [77.59 + (Math.random() * 0.1 - 0.05), 12.97 + (Math.random() * 0.1 - 0.05)] } }
      });
    }
    const orgDocs = await Organization.insertMany(organizations);
    console.log(`✔ Successfully inserted ${orgDocs.length} organizations (20 clinics, 20 hospitals).`);

    // 4. Seed 1000 Patients
    console.log('Constructing 1,000 patient records...');
    const patients = [];
    for (let i = 1; i <= 1000; i++) {
      patients.push({
        email: `patient${i}@arogyax.com`,
        passwordHash,
        roles: ['patient'],
        basicInfo: { name: `Patient Family ${i}`, phone: `9666123${String(i).padStart(3, '0')}` },
        staticLocation: {
          geo: {
            type: 'Point',
            coordinates: [77.59 + (Math.random() * 0.1 - 0.05), 12.97 + (Math.random() * 0.1 - 0.05)]
          },
          digipin: `PATPIN-${300000 + i}`,
          city: 'Bangalore',
          state: 'Karnataka',
          pincode: '560003'
        },
        patientProfile: { managedPatients: [] }
      });
    }
    const patientDocs = await User.insertMany(patients);
    console.log(`✔ Successfully inserted ${patientDocs.length} patient records.`);

    // 5. Update Patient Profiles with Varying Family sizes (1 to 5 members)
    console.log('Interlinking patient profile family trees (1-5 members)...');
    const bulkUpdates = [];
    for (let i = 0; i < patientDocs.length; i++) {
      const familySize = (i % 5) + 1; // Generates rotation of sizes: 1, 2, 3, 4, 5
      const linkedMembers = [];

      for (let k = 0; k < familySize; k++) {
        // Pick unique sibling patient records in database
        const targetIdx = (i + k + 1) % patientDocs.length;
        linkedMembers.push(patientDocs[targetIdx]._id);
      }

      bulkUpdates.push({
        updateOne: {
          filter: { _id: patientDocs[i]._id },
          update: { $set: { 'patientProfile.managedPatients': linkedMembers } }
        }
      });
    }

    console.log('Executing batch updates to interlink families...');
    await User.bulkWrite(bulkUpdates);
    console.log('✔ Successfully structured all patient family linkages.');

    console.log('\n====================================================');
    console.log('      AROGYAX DATABASE SEED RUN COMPLETED SUCCESSFULLY');
    console.log('====================================================');

  } catch (error) {
    console.error('❌ Seeder crashed with fatal error:', error);
  } finally {
    await closeConnections();
    process.exit(0);
  }
}

seedData();
