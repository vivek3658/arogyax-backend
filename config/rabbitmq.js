import amqp from 'amqplib';
import dotenv from 'dotenv';
import net from 'net';

dotenv.config();

const rabbitmqUri = process.env.RABBITMQ_URI || 'amqp://127.0.0.1:5672';

let connection = null;
let channel = null;
export const QUEUE_NAME = 'email_otp_queue';

/**
 * TCP pre-flight connection check to see if a service is online.
 */
function checkPortOpen(port, host) {
  return new Promise((resolve) => {
    const socket = new net.Socket();
    socket.setTimeout(250); // Fast timeout for local systems
    
    socket.on('connect', () => {
      socket.destroy();
      resolve(true);
    });
    
    socket.on('timeout', () => {
      socket.destroy();
      resolve(false);
    });
    
    socket.on('error', () => {
      socket.destroy();
      resolve(false);
    });
    
    socket.connect(port, host);
  });
}

/**
 * Mock RabbitMQ Channel to run messaging logic offline.
 */
class MockChannel {
  constructor() {
    this.consumers = [];
    this.messages = [];
  }

  async assertQueue(queue, options) {
    console.log(`[Mock AMQP Channel] Asserted queue: "${queue}"`);
    return { queue };
  }

  async prefetch(count) {
    console.log(`[Mock AMQP Channel] Prefetch limit set to: ${count}`);
  }

  sendToQueue(queue, content, options) {
    const msg = {
      content,
      properties: options,
      fields: { deliveryTag: Date.now() }
    };

    if (this.consumers.length > 0) {
      setTimeout(() => {
        const handler = this.consumers[0];
        handler(msg);
      }, 50);
    } else {
      this.messages.push(msg);
    }
    return true;
  }

  consume(queue, callback, options) {
    console.log(`[Mock AMQP Channel] Consumer registered for "${queue}"`);
    this.consumers.push(callback);

    if (this.messages.length > 0) {
      const messagesToDrain = [...this.messages];
      this.messages = [];
      messagesToDrain.forEach((msg) => {
        setTimeout(() => callback(msg), 50);
      });
    }
  }

  ack(msg) {
    // Mock ACK success
  }

  nack(msg, allUpTo, requeue) {
    // Mock NACK success
  }

  async close() {
    console.log('[Mock AMQP Channel] Channel closed.');
  }
}

class MockConnection {
  async createChannel() {
    return new MockChannel();
  }
  async close() {
    console.log('[Mock AMQP Connection] Connection closed.');
  }
}

export async function connectRabbitMQ() {
  let host = '127.0.0.1';
  let port = 5672;
  
  try {
    const url = new URL(rabbitmqUri);
    host = url.hostname || '127.0.0.1';
    port = url.port ? parseInt(url.port, 10) : 5672;
  } catch (e) {
    const match = rabbitmqUri.match(/amqp:\/\/([^:]+):(\d+)/);
    if (match) {
      host = match[1];
      port = parseInt(match[2], 10);
    }
  }

  const isOnline = await checkPortOpen(port, host);

  if (isOnline) {
    try {
      connection = await amqp.connect(rabbitmqUri);
      channel = await connection.createChannel();
      await channel.assertQueue(QUEUE_NAME, {
        durable: true
      });
      console.log(`RabbitMQ connected. Queue "${QUEUE_NAME}" is active.`);
      return { connection, channel };
    } catch (error) {
      console.warn(`[RabbitMQ Connect Error] Failed connecting even though port is open. Falling back to mock.`, error.message);
    }
  }

  console.warn(`[RabbitMQ Alert] RabbitMQ server not detected at ${host}:${port}. Using Mock RabbitMQ client.`);
  connection = new MockConnection();
  channel = await connection.createChannel();
  await channel.assertQueue(QUEUE_NAME);
  
  return { connection, channel };
}

export function getChannel() {
  return channel;
}

export async function closeRabbitMQ() {
  try {
    if (channel) {
      await channel.close();
      channel = null;
    }
    if (connection) {
      await connection.close();
      connection = null;
    }
    console.log('RabbitMQ connection closed.');
  } catch (err) {
    console.error('Error closing RabbitMQ:', err.message);
  }
}
