import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';
import { DemoModule } from './demo.module.js';
import { DemoRunner } from './demo-runner.service.js';

// Tugas rilis dan data demo (lihat DemoRunner):
//   node dist/demo/demo-cli.js release   pre-deploy, setelah migrate deploy
//   node dist/demo/demo-cli.js reset     cron harian (SEED_DEMO=true)
// Development: npm run build lalu npm run demo:reset.
const COMMANDS = ['release', 'reset'] as const;
type Command = (typeof COMMANDS)[number];

const command = process.argv[2] as Command;
if (!COMMANDS.includes(command)) {
  process.stderr.write(
    `Pakai: node dist/demo/demo-cli.js <${COMMANDS.join('|')}>\n`,
  );
  process.exit(2);
}

const app = await NestFactory.createApplicationContext(DemoModule, {
  bufferLogs: true,
});
app.useLogger(app.get(Logger));
try {
  const runner = app.get(DemoRunner);
  await (command === 'release' ? runner.release() : runner.reset());
} finally {
  // Menutup koneksi Redis (BullMQ) supaya proses selesai dan cron Railway
  // tidak dianggap masih berjalan.
  await app.close();
}
