const net = require('net');
const { v4: uuidv4 } = require('uuid');
const logger = require('../../src/utils/logger').child('socks5-proxy');

/**
 * SOCKS5 Protocol Implementation (RFC 1928)
 * 
 * Handshake phases:
 * 1. Greeting (version + auth methods)
 * 2. Authentication (username/password - RFC 1929)
 * 3. Request (CONNECT to target host:port)
 * 4. Data relay
 */

const SOCKS_VERSION = 0x05;
const AUTH_METHODS = {
  NO_AUTH: 0x00,
  USERNAME_PASSWORD: 0x02,
  NO_ACCEPTABLE: 0xFF,
};
const COMMANDS = {
  CONNECT: 0x01,
  BIND: 0x02,
  UDP_ASSOCIATE: 0x03,
};
const ADDRESS_TYPES = {
  IPV4: 0x01,
  DOMAIN: 0x03,
  IPV6: 0x04,
};
const REPLY_CODES = {
  SUCCESS: 0x00,
  GENERAL_FAILURE: 0x01,
  CONNECTION_NOT_ALLOWED: 0x02,
  NETWORK_UNREACHABLE: 0x03,
  HOST_UNREACHABLE: 0x04,
  CONNECTION_REFUSED: 0x05,
  TTL_EXPIRED: 0x06,
  COMMAND_NOT_SUPPORTED: 0x07,
  ADDRESS_TYPE_NOT_SUPPORTED: 0x08,
};

const socks5Handler = (socket, deviceSelector, metering) => {
  let authenticated = false;
  let clientUser = null;
  let phase = 'greeting'; // greeting -> auth -> request -> relay

  socket.once('data', async (data) => {
    try {
      // ── Phase 1: Greeting ──────────────────────────────────
      if (data[0] !== SOCKS_VERSION) {
        logger.warn('Invalid SOCKS version');
        socket.end();
        return;
      }

      const numMethods = data[1];
      const methods = Array.from(data.slice(2, 2 + numMethods));

      // We require username/password auth
      if (methods.includes(AUTH_METHODS.USERNAME_PASSWORD)) {
        // Respond: SOCKS5, use username/password
        socket.write(Buffer.from([SOCKS_VERSION, AUTH_METHODS.USERNAME_PASSWORD]));
        phase = 'auth';
      } else if (methods.includes(AUTH_METHODS.NO_AUTH)) {
        // Allow no-auth for testing
        socket.write(Buffer.from([SOCKS_VERSION, AUTH_METHODS.NO_AUTH]));
        authenticated = true;
        phase = 'request';
      } else {
        socket.write(Buffer.from([SOCKS_VERSION, AUTH_METHODS.NO_ACCEPTABLE]));
        socket.end();
        return;
      }

      // ── Phase 2: Authentication ───────────────────────────
      socket.once('data', async (authData) => {
        try {
          if (phase === 'auth') {
            // RFC 1929: username/password auth
            const ver = authData[0]; // should be 0x01
            const uLen = authData[1];
            const username = authData.slice(2, 2 + uLen).toString();
            const pLen = authData[2 + uLen];
            const password = authData.slice(3 + uLen, 3 + uLen + pLen).toString();

            // Authenticate using API key (username = api key, password = ignored)
            clientUser = await deviceSelector.authenticateClient(username);

            if (!clientUser) {
              // Auth failure
              socket.write(Buffer.from([0x01, 0x01]));
              socket.end();
              logger.warn(`SOCKS5 auth failed for user: ${username.slice(0, 8)}...`);
              return;
            }

            // Auth success
            socket.write(Buffer.from([0x01, 0x00]));
            authenticated = true;
            phase = 'request';

            // Wait for request
            socket.once('data', (reqData) => handleRequest(reqData, socket, deviceSelector, metering, clientUser));
          } else {
            // Already authenticated (no-auth), this data IS the request
            handleRequest(authData, socket, deviceSelector, metering, clientUser);
          }
        } catch (error) {
          logger.error('SOCKS5 auth error:', error.message);
          socket.end();
        }
      });
    } catch (error) {
      logger.error('SOCKS5 greeting error:', error.message);
      socket.end();
    }
  });

  socket.on('error', (err) => {
    logger.debug(`SOCKS5 socket error: ${err.message}`);
  });
};

/**
 * Handle SOCKS5 CONNECT request
 */
async function handleRequest(data, socket, deviceSelector, metering, clientUser) {
  try {
    if (data[0] !== SOCKS_VERSION) {
      sendReply(socket, REPLY_CODES.GENERAL_FAILURE);
      return;
    }

    const command = data[1];
    // data[2] is reserved

    if (command !== COMMANDS.CONNECT) {
      sendReply(socket, REPLY_CODES.COMMAND_NOT_SUPPORTED);
      return;
    }

    // Parse target address
    const addrType = data[3];
    let targetHost;
    let portOffset;

    if (addrType === ADDRESS_TYPES.IPV4) {
      targetHost = `${data[4]}.${data[5]}.${data[6]}.${data[7]}`;
      portOffset = 8;
    } else if (addrType === ADDRESS_TYPES.DOMAIN) {
      const domainLen = data[4];
      targetHost = data.slice(5, 5 + domainLen).toString();
      portOffset = 5 + domainLen;
    } else if (addrType === ADDRESS_TYPES.IPV6) {
      const ipv6Parts = [];
      for (let i = 0; i < 16; i += 2) {
        ipv6Parts.push(data.readUInt16BE(4 + i).toString(16));
      }
      targetHost = ipv6Parts.join(':');
      portOffset = 20;
    } else {
      sendReply(socket, REPLY_CODES.ADDRESS_TYPE_NOT_SUPPORTED);
      return;
    }

    const targetPort = data.readUInt16BE(portOffset);

    logger.debug(`SOCKS5 CONNECT: ${targetHost}:${targetPort}`);

    // Select device
    const country = null; // SOCKS5 doesn't have custom headers for country
    const device = await deviceSelector.selectDevice({
      country,
      protocol: 'socks5',
    });

    if (!device) {
      sendReply(socket, REPLY_CODES.GENERAL_FAILURE);
      logger.warn('SOCKS5: No available devices');
      return;
    }

    // Start metering session
    const sessionId = await metering.startSession({
      deviceId: device.deviceId,
      userId: device.userId,
      clientIp: socket.remoteAddress,
      targetHost,
      targetPort,
      protocol: 'socks5',
    });

    // Connect to target (MVP: direct connection; Production: through device tunnel)
    const targetSocket = net.connect(targetPort, targetHost, () => {
      // Send success reply
      const reply = Buffer.alloc(10);
      reply[0] = SOCKS_VERSION;
      reply[1] = REPLY_CODES.SUCCESS;
      reply[2] = 0x00; // reserved
      reply[3] = ADDRESS_TYPES.IPV4;
      // Bind address (0.0.0.0:0)
      reply.writeUInt16BE(0, 8);
      socket.write(reply);

      // Relay data
      targetSocket.on('data', (chunk) => {
        metering.recordBytes(sessionId, 'received', chunk.length);
        socket.write(chunk);
      });

      socket.on('data', (chunk) => {
        metering.recordBytes(sessionId, 'sent', chunk.length);
        targetSocket.write(chunk);
      });

      const cleanup = (status = 'completed') => {
        metering.endSession(sessionId, status);
        targetSocket.destroy();
        socket.destroy();
      };

      targetSocket.on('end', () => cleanup());
      socket.on('end', () => cleanup());
      targetSocket.on('error', (err) => {
        logger.debug(`SOCKS5 target error: ${err.message}`);
        cleanup('failed');
      });
      socket.on('error', (err) => {
        logger.debug(`SOCKS5 client error: ${err.message}`);
        cleanup('failed');
      });
    });

    targetSocket.on('error', (err) => {
      logger.error(`SOCKS5 connection error to ${targetHost}:${targetPort}: ${err.message}`);

      let replyCode = REPLY_CODES.GENERAL_FAILURE;
      if (err.code === 'ECONNREFUSED') replyCode = REPLY_CODES.CONNECTION_REFUSED;
      if (err.code === 'EHOSTUNREACH') replyCode = REPLY_CODES.HOST_UNREACHABLE;
      if (err.code === 'ENETUNREACH') replyCode = REPLY_CODES.NETWORK_UNREACHABLE;

      sendReply(socket, replyCode);
      metering.endSession(sessionId, 'failed', err.message);
    });
  } catch (error) {
    logger.error('SOCKS5 request handler error:', error.message);
    sendReply(socket, REPLY_CODES.GENERAL_FAILURE);
  }
}

/**
 * Send a SOCKS5 reply
 */
function sendReply(socket, replyCode) {
  const reply = Buffer.alloc(10);
  reply[0] = SOCKS_VERSION;
  reply[1] = replyCode;
  reply[2] = 0x00;
  reply[3] = ADDRESS_TYPES.IPV4;
  socket.write(reply);
  if (replyCode !== REPLY_CODES.SUCCESS) {
    socket.end();
  }
}

module.exports = { socks5Handler };
