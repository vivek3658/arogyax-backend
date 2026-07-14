import { getChannel, QUEUE_NAME } from '../config/rabbitmq.js';

/**
 * Publishes user email and generated OTP to the RabbitMQ queue.
 */
export async function publishEmailOTP(email, otp) {
  const channel = getChannel();
  if (!channel) {
    throw new Error('RabbitMQ channel is not initialized.');
  }

  const payload = {
    email,
    otp,
    timestamp: new Date().toISOString()
  };

  const messageBuffer = Buffer.from(JSON.stringify(payload));
  
  // Publish to queue. Use persistent option to ensure messages survive broker restarts.
  const success = channel.sendToQueue(QUEUE_NAME, messageBuffer, {
    persistent: true
  });

  if (success) {
    console.log(`[Queue] Published OTP to "${QUEUE_NAME}" for: ${email}`);
  } else {
    console.error(`[Queue] Failed to push OTP to queue for: ${email}`);
  }

  return success;
}
