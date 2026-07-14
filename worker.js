import { connectRabbitMQ, QUEUE_NAME } from './config/rabbitmq.js';

/**
 * RabbitMQ worker to consume user OTP generation requests.
 */
async function startWorker() {
  console.log('----------------------------------------------------');
  console.log('Initializing ArogyaX OTP Dispatch Worker...');
  console.log('----------------------------------------------------');

  try {
    const { connection, channel } = await connectRabbitMQ();

    // Control concurrency: limit the number of unacknowledged messages on this worker to 5
    await channel.prefetch(5);

    console.log(`[*] Worker active. Subscribed to queue: "${QUEUE_NAME}"`);
    console.log('[-] Waiting for registration logs...');

    channel.consume(QUEUE_NAME, (msg) => {
      if (msg !== null) {
        try {
          const payloadString = msg.content.toString();
          const { email, otp, timestamp } = JSON.parse(payloadString);

          console.log(`\n[OTP Worker] Transaction Logged:`);
          console.log(`   - Time:       ${new Date().toISOString()}`);
          console.log(`   - Target:     ${email}`);
          console.log(`   - OTP code:   ${otp}`);
          console.log(`   - Created At: ${timestamp}`);
          console.log(`   - Status:     [SIMULATED DISPATCH SUCCESSFUL]`);

          // Acknowledge the message to dequeue it
          channel.ack(msg);
        } catch (error) {
          console.error('[OTP Worker] Error parsing message payload:', error.message);
          // Reject message without requeuing (since it was bad JSON)
          channel.nack(msg, false, false);
        }
      }
    }, {
      noAck: false // require explicit acknowledgements (safer for critical queues)
    });

    // Graceful cleanup
    const gracefulShutdown = async () => {
      console.log('\nGracefully terminating worker connections...');
      try {
        await channel.close();
        await connection.close();
        console.log('Worker closed down successfully.');
        process.exit(0);
      } catch (err) {
        console.error('Error during shutdown:', err.message);
        process.exit(1);
      }
    };

    process.on('SIGINT', gracefulShutdown);
    process.on('SIGTERM', gracefulShutdown);

  } catch (error) {
    console.error('Fatal: Worker crashed during initialization:', error.message);
    process.exit(1);
  }
}

startWorker();
