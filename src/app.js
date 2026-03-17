const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const morgan = require('morgan');
const { authRoutes, deviceRoutes, adminRoutes, metricsRoutes } = require('./routes');
const { apiLimiter, notFound, errorHandler } = require('./middleware');

const app = express();

// ── Security ──────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.CORS_ORIGIN || '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-API-Key', 'X-Internal-Secret'],
}));

// ── Body Parsing ──────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ── Compression ───────────────────────────────────────────────
app.use(compression());

// ── Logging ───────────────────────────────────────────────────
if (process.env.NODE_ENV !== 'test') {
  app.use(morgan('combined'));
}

// ── Rate Limiting ─────────────────────────────────────────────
app.use('/api/', apiLimiter);

// ── Health Check ──────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.status(200).json({
    success: true,
    status: 'healthy',
    service: 'proxy-network-api',
    timestamp: new Date().toISOString(),
    uptime: process.uptime(),
  });
});

// ── API Routes ────────────────────────────────────────────────
app.use('/api/v1/auth', authRoutes);
app.use('/api/v1/devices', deviceRoutes);
app.use('/api/v1/admin', adminRoutes);
app.use('/api/v1/metrics', metricsRoutes);

// ── API Documentation (basic) ─────────────────────────────────
app.get('/api/v1', (req, res) => {
  res.json({
    success: true,
    message: 'ProxyPrototype API v1',
    endpoints: {
      auth: {
        'POST /api/v1/auth/register': 'Register a new user',
        'POST /api/v1/auth/login': 'Login and get JWT tokens',
        'POST /api/v1/auth/refresh': 'Refresh access token',
        'POST /api/v1/auth/logout': 'Logout (requires auth)',
        'GET /api/v1/auth/me': 'Get current user profile',
        'POST /api/v1/auth/api-key': 'Generate API key (business)',
      },
      devices: {
        'POST /api/v1/devices/register': 'Register a new device',
        'GET /api/v1/devices': 'List user devices',
        'GET /api/v1/devices/:deviceId': 'Get device details',
        'PUT /api/v1/devices/:deviceId': 'Update device',
        'DELETE /api/v1/devices/:deviceId': 'Remove device',
      },
      metrics: {
        'GET /api/v1/metrics/wallet': 'Get wallet balance',
        'GET /api/v1/metrics/transactions': 'Transaction history',
        'POST /api/v1/metrics/withdraw': 'Request withdrawal',
        'GET /api/v1/metrics/bandwidth': 'Bandwidth usage stats',
      },
      admin: {
        'GET /api/v1/admin/users': 'List users',
        'PUT /api/v1/admin/users/:userId/ban': 'Ban user',
        'PUT /api/v1/admin/users/:userId/unban': 'Unban user',
        'GET /api/v1/admin/devices': 'List all devices',
        'GET /api/v1/admin/blacklist': 'List blacklist entries',
        'POST /api/v1/admin/blacklist': 'Add blacklist entry',
        'DELETE /api/v1/admin/blacklist/:id': 'Remove blacklist entry',
        'GET /api/v1/admin/stats': 'System statistics',
      },
    },
  });
});

// ── Error Handling ────────────────────────────────────────────
app.use(notFound);
app.use(errorHandler);

module.exports = app;
