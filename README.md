# ProxyPrototype — Residential Proxy Network Backend

A production-grade backend system for a Honeygain-like residential proxy network. Users share their residential IP addresses by running a client application, while business clients route their HTTP/HTTPS/SOCKS5 traffic through these devices. Bandwidth usage is metered and users earn credits accordingly.

## Architecture

```
┌─────────────────┐         ┌──────────────────┐        ┌────────────────┐
│  User Device    │◄──WS──►│  Device Manager   │◄─────►│     Redis      │
│  (Client App)   │         │  (WebSocket)      │        │  (Registry)    │
└─────────────────┘         └──────┬───────────┘        └───────┬────────┘
                                   │                            │
                                   │ tunnel request             │ device lookup
                                   ▼                            │
┌─────────────────┐         ┌──────────────────┐               │
│  Business       │──HTTP──►│  Proxy Gateway   │◄──────────────┘
│  Client         │  SOCKS5 │  (HTTP + SOCKS5)  │
└─────────────────┘         └──────┬───────────┘
                                   │ usage events
                                   ▼
                            ┌──────────────────┐        ┌────────────────┐
                            │  Bull Queue      │──────►│ Billing Worker  │
                            │  (traffic-logs)  │        │  (Aggregation)  │
                            └──────────────────┘        └───────┬────────┘
                                                                │
┌─────────────────┐                                             │
│  Web Dashboard  │──REST──►┌──────────────────┐               │
│  (Frontend)     │         │  API Server       │◄──────────────┘
└─────────────────┘         │  (Express.js)     │
                            └──────┬───────────┘
                                   │
                                   ▼
                            ┌──────────────────┐
                            │    MongoDB       │
                            │  (Primary Store)  │
                            └──────────────────┘
```

## Services

| Service | Port | Description |
|---------|------|-------------|
| **API Server** | 3000 | REST API for user auth, device management, admin, billing |
| **Device Manager** | 8081 | WebSocket server for device connections & tunnel management |
| **Proxy Gateway** | 8080 (HTTP) / 1080 (SOCKS5) | Accepts proxy traffic from business clients |
| **Billing Worker** | — | Queue consumer for traffic log aggregation |

## Tech Stack

- **Runtime**: Node.js 20+
- **API Framework**: Express.js
- **WebSocket**: ws (raw WebSocket)
- **Database**: MongoDB 7+ (Mongoose ODM)
- **Cache/Registry**: Redis 7+ (ioredis)
- **Queue**: Bull (Redis-backed)
- **Auth**: JWT (access + refresh tokens)
- **Containerization**: Docker + Docker Compose

## Quick Start

### Prerequisites

- Node.js 20+
- MongoDB (local or Atlas)
- Redis

### 1. Install Dependencies

```bash
npm install
```

### 2. Configure Environment

```bash
cp .env.example .env
# Edit .env with your MongoDB/Redis connection details
```

### 3. Seed Database

```bash
npm run seed
```

This creates test accounts:
- **Admin**: admin@proxynet.io / admin123
- **Users**: alice@example.com / password123, bob@example.com / password123
- **Business**: business@example.com / business123 (outputs API key)

### 4. Start All Services

```bash
# Development (all services with hot reload)
npm run start:all

# Or start individually
npm run dev                 # API Server
npm run start:device-manager # Device Manager
npm run start:gateway        # Proxy Gateway
npm run start:billing-worker # Billing Worker
```

### 5. Docker Compose (Production)

```bash
docker-compose up -d
```

## API Reference

Base URL: `http://localhost:3000/api/v1`

### Authentication

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/auth/register` | Register new account |
| POST | `/auth/login` | Login → JWT tokens |
| POST | `/auth/refresh` | Refresh access token |
| POST | `/auth/logout` | Logout (revoke tokens) |
| GET | `/auth/me` | Get current profile |
| POST | `/auth/api-key` | Generate API key (business) |

### Devices

| Method | Endpoint | Description |
|--------|----------|-------------|
| POST | `/devices/register` | Register new device → device token |
| GET | `/devices` | List user's devices |
| GET | `/devices/:deviceId` | Get device details |
| PUT | `/devices/:deviceId` | Update device name/type |
| DELETE | `/devices/:deviceId` | Remove device |

### Billing & Metrics

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/metrics/wallet` | Get wallet balance |
| GET | `/metrics/bandwidth` | Bandwidth usage stats |
| GET | `/metrics/transactions` | Transaction history |
| POST | `/metrics/withdraw` | Request withdrawal ($5 min) |

### Admin (requires admin role)

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/admin/users` | List all users |
| PUT | `/admin/users/:id/ban` | Ban user + all devices |
| PUT | `/admin/users/:id/unban` | Unban user |
| GET | `/admin/devices` | List all devices (filterable) |
| GET | `/admin/stats` | System-wide statistics |
| POST | `/admin/blacklist` | Add domain/IP to blacklist |
| GET | `/admin/blacklist` | List blacklist entries |
| DELETE | `/admin/blacklist/:id` | Remove blacklist entry |

## Usage Examples

### Register & Login

```bash
# Register
curl -X POST http://localhost:3000/api/v1/auth/register \
  -H "Content-Type: application/json" \
  -d '{"email":"user@test.com","password":"pass123","fullName":"Test User"}'

# Login
curl -X POST http://localhost:3000/api/v1/auth/login \
  -H "Content-Type: application/json" \
  -d '{"email":"user@test.com","password":"pass123"}'
```

### Register a Device

```bash
curl -X POST http://localhost:3000/api/v1/devices/register \
  -H "Authorization: Bearer YOUR_JWT_TOKEN" \
  -H "Content-Type: application/json" \
  -d '{"name":"My Laptop","type":"desktop"}'
```

### Use Proxy (Business Client)

```bash
# HTTP Proxy
curl -x http://localhost:8080 \
  -H "X-API-Key: YOUR_API_KEY" \
  -H "X-Proxy-Country: US" \
  http://httpbin.org/ip

# SOCKS5 Proxy
curl --socks5 localhost:1080 \
  --proxy-user YOUR_API_KEY:unused \
  http://httpbin.org/ip
```

## Project Structure

```
ProxyPrototype/
├── src/                        # API Server
│   ├── app.js                  # Express app setup
│   ├── server.js               # Entry point
│   ├── config/                 # Configuration
│   │   ├── index.js            # Env vars
│   │   └── database.js         # MongoDB connection
│   ├── models/                 # Mongoose schemas
│   │   ├── User.js             # Users + wallets + API keys
│   │   ├── Device.js           # Devices + capabilities
│   │   ├── Session.js          # Proxy sessions
│   │   ├── TrafficLog.js       # Raw bandwidth logs
│   │   ├── Transaction.js      # Earnings/withdrawals
│   │   └── Blacklist.js        # Domain/IP blacklist
│   ├── routes/                 # Route definitions
│   ├── controllers/            # Route handlers
│   ├── services/               # Business logic
│   │   ├── authService.js      # JWT, registration, login
│   │   ├── deviceService.js    # Device CRUD + Redis registry
│   │   └── billingService.js   # Traffic logging + wallets
│   ├── middleware/             # Auth, rate limiting, errors
│   └── utils/                  # Logger, Redis, Queue, helpers
├── device-manager/             # WebSocket Server
│   ├── server.js               # Entry + internal API
│   ├── connectionManager.js    # WS connection lifecycle
│   └── tunnelHandler.js        # Reverse tunnel management
├── gateway/                    # Proxy Gateway
│   ├── index.js                # Entry (HTTP + SOCKS5 servers)
│   ├── deviceSelector.js       # Weighted device selection
│   ├── metering.js             # Session + byte tracking
│   └── protocols/
│       ├── http.js             # HTTP/HTTPS CONNECT handler
│       └── socks5.js           # SOCKS5 (RFC 1928) handler
├── billing-worker/             # Queue Consumer
│   └── index.js                # Traffic aggregation + wallet updates
├── scripts/
│   └── seed.js                 # Database seeder
├── docker-compose.yml          # Full stack orchestration
├── Dockerfile                  # Node.js container
└── .env.example                # Environment template
```

## Security Features

- **JWT Authentication** with short-lived access tokens + refresh token rotation
- **Token Blacklisting** via Redis for immediate logout
- **API Key Auth** with SHA-256 hashing (business clients)
- **IP Whitelisting** for business accounts
- **Rate Limiting** (general API + auth brute-force protection)
- **Domain/IP Blacklisting** for proxy traffic filtering
- **Device Trust Scoring** for fraud detection
- **Helmet.js** security headers
- **CORS** protection

## Scaling Strategy

- **API Server**: Stateless, horizontally scaled behind load balancer
- **Device Manager**: Sticky sessions via Redis device registry mapping deviceId → instance
- **Proxy Gateway**: Stateless, Redis-backed device selection
- **Billing Worker**: Multiple consumers on same Bull queue

## License

MIT
