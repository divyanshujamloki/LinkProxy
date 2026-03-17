require('dotenv').config();
const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const config = require('../src/config');
const { User, Device, Blacklist } = require('../src/models');
const { generateToken, hashToken } = require('../src/utils/helpers');

/**
 * Seed script to populate the database with test data
 * Run with: npm run seed
 */

const seed = async () => {
  try {
    await mongoose.connect(config.mongodbUri);
    console.log('Connected to MongoDB');

    // Clear existing data
    console.log('Clearing existing data...');
    await User.deleteMany({});
    await Device.deleteMany({});
    await Blacklist.deleteMany({});

    // ── Create Admin User ────────────────────────────────────
    const admin = await User.create({
      email: 'admin@proxynet.io',
      passwordHash: 'admin123',
      fullName: 'System Admin',
      role: 'admin',
      wallet: { balance: 0, pending: 0, totalEarned: 0 },
    });
    console.log(`✓ Admin created: admin@proxynet.io / admin123`);

    // ── Create Test Users ────────────────────────────────────
    const users = [];
    const testUsers = [
      { email: 'alice@example.com', name: 'Alice Johnson', role: 'user' },
      { email: 'bob@example.com', name: 'Bob Smith', role: 'user' },
      { email: 'charlie@example.com', name: 'Charlie Brown', role: 'user' },
    ];

    for (const u of testUsers) {
      const user = await User.create({
        email: u.email,
        passwordHash: 'password123',
        fullName: u.name,
        role: u.role,
        wallet: {
          balance: Math.floor(Math.random() * 5000),
          pending: Math.floor(Math.random() * 1000),
          totalEarned: Math.floor(Math.random() * 10000),
        },
      });
      users.push(user);
      console.log(`✓ User created: ${u.email} / password123`);
    }

    // ── Create Business Client ───────────────────────────────
    const rawApiKey = `pk_${generateToken(32)}`;
    const business = await User.create({
      email: 'business@example.com',
      passwordHash: 'business123',
      fullName: 'Business Client Inc.',
      role: 'business',
      apiKeys: [
        {
          key: rawApiKey.slice(0, 8) + '...' + rawApiKey.slice(-4),
          keyHash: hashToken(rawApiKey),
          name: 'Production Key',
        },
      ],
    });
    console.log(`✓ Business client created: business@example.com / business123`);
    console.log(`  API Key: ${rawApiKey}`);

    // ── Create Test Devices ──────────────────────────────────
    const countries = ['US', 'GB', 'DE', 'FR', 'JP', 'BR', 'IN', 'AU', 'CA', 'KR'];
    const cities = {
      US: ['New York', 'Los Angeles', 'Chicago'],
      GB: ['London', 'Manchester', 'Birmingham'],
      DE: ['Berlin', 'Munich', 'Hamburg'],
      FR: ['Paris', 'Lyon', 'Marseille'],
      JP: ['Tokyo', 'Osaka', 'Kyoto'],
      BR: ['São Paulo', 'Rio de Janeiro', 'Brasília'],
      IN: ['Mumbai', 'Delhi', 'Bangalore'],
      AU: ['Sydney', 'Melbourne', 'Brisbane'],
      CA: ['Toronto', 'Vancouver', 'Montreal'],
      KR: ['Seoul', 'Busan', 'Incheon'],
    };

    let deviceCount = 0;
    for (const user of users) {
      const numDevices = 2 + Math.floor(Math.random() * 3); // 2-4 devices per user
      for (let i = 0; i < numDevices; i++) {
        const country = countries[Math.floor(Math.random() * countries.length)];
        const city = cities[country][Math.floor(Math.random() * cities[country].length)];
        const deviceId = uuidv4();
        const rawToken = `dt_${generateToken(32)}`;

        await Device.create({
          deviceId,
          userId: user._id,
          name: `${user.fullName.split(' ')[0]}'s Device ${i + 1}`,
          type: ['desktop', 'mobile', 'router'][Math.floor(Math.random() * 3)],
          tokenHash: hashToken(rawToken),
          ip: `${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}.${Math.floor(Math.random() * 255)}`,
          country,
          city,
          status: Math.random() > 0.3 ? 'offline' : 'offline', // all start offline
          capabilities: {
            maxBandwidthKbps: [5000, 10000, 25000, 50000][Math.floor(Math.random() * 4)],
            supportsHttp: true,
            supportsHttps: true,
            supportsSocks5: Math.random() > 0.5,
          },
          stats: {
            totalBytesSent: Math.floor(Math.random() * 1024 * 1024 * 1024),
            totalBytesReceived: Math.floor(Math.random() * 1024 * 1024 * 1024),
            totalSessions: Math.floor(Math.random() * 500),
          },
          trustScore: 70 + Math.floor(Math.random() * 30),
        });

        deviceCount++;
      }
    }
    console.log(`✓ ${deviceCount} devices created across ${users.length} users`);

    // ── Create Blacklist Entries ─────────────────────────────
    const blacklistDomains = [
      { value: 'malware-site.com', category: 'malware', reason: 'Known malware distribution' },
      { value: 'torrent-tracker.net', category: 'torrent', reason: 'Torrent tracker' },
      { value: 'phishing-page.org', category: 'spam', reason: 'Phishing site' },
    ];

    for (const entry of blacklistDomains) {
      await Blacklist.create({
        type: 'domain',
        ...entry,
        addedBy: admin._id,
      });
    }
    console.log(`✓ ${blacklistDomains.length} blacklist entries created`);

    // ── Summary ──────────────────────────────────────────────
    console.log('\n════════════════════════════════════════════════');
    console.log('  Seed Complete!');
    console.log('════════════════════════════════════════════════');
    console.log('  Admin     : admin@proxynet.io / admin123');
    console.log('  Users     : alice@example.com / password123');
    console.log('              bob@example.com / password123');
    console.log('              charlie@example.com / password123');
    console.log('  Business  : business@example.com / business123');
    console.log(`  API Key   : ${rawApiKey}`);
    console.log(`  Devices   : ${deviceCount}`);
    console.log('════════════════════════════════════════════════\n');

    await mongoose.connection.close();
    process.exit(0);
  } catch (error) {
    console.error('Seed error:', error);
    process.exit(1);
  }
};

seed();
