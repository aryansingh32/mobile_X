import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';

/**
 * Log level is configurable so production can be turned up to `debug`
 * temporarily without a code change.
 */
const level = process.env.LOG_LEVEL || 'info';

/**
 * On a container platform (Railway) the filesystem is ephemeral and per
 * replica: file transports are useful locally and for the /admin/logs tail,
 * but they are NOT the durable record — stdout is, because that's what the
 * platform ships to its own log aggregator. Setting LOG_TO_FILES=false turns
 * the file transports off entirely for deployments where they're pure
 * overhead.
 *
 * The previous setup used plain `winston.transports.File`, which never
 * rotates or prunes: logs/combined.log grew without bound until the disk
 * filled. `winston-daily-rotate-file` was already a dependency — it just
 * wasn't wired up.
 */
const fileLoggingEnabled = process.env.LOG_TO_FILES !== 'false';

const transports: winston.transport[] = [
  new winston.transports.Console({
    // Structured JSON in production so the platform's log aggregator can
    // parse it; the colorized one-liner is only readable for a human tailing
    // a dev terminal.
    format: process.env.NODE_ENV === 'production'
      ? winston.format.json()
      : winston.format.combine(winston.format.colorize(), winston.format.simple()),
  }),
];

if (fileLoggingEnabled) {
  transports.push(
    new DailyRotateFile({
      filename: 'logs/error-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      level: 'error',
      maxSize: '20m',
      maxFiles: '14d',
      zippedArchive: true,
      // Kept in sync with adminController's getSystemLogs, which tails this.
      createSymlink: true,
      symlinkName: 'error.log',
    }),
    new DailyRotateFile({
      filename: 'logs/combined-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      maxSize: '20m',
      maxFiles: '7d',
      zippedArchive: true,
      createSymlink: true,
      symlinkName: 'combined.log',
    }),
  );
}

const logger = winston.createLogger({
  level,
  format: winston.format.combine(
    winston.format.timestamp({ format: 'YYYY-MM-DD HH:mm:ss' }),
    winston.format.errors({ stack: true }),
    winston.format.splat(),
    winston.format.json()
  ),
  defaultMeta: { service: 'rewarded-backend' },
  transports,
  // Without these, an uncaught exception or an unhandled promise rejection
  // takes the process down with nothing written anywhere — the failures you
  // most need a record of were the ones least likely to be logged.
  exceptionHandlers: transports,
  rejectionHandlers: transports,
  exitOnError: false,
});

export default logger;
