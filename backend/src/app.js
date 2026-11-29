const express = require('express');
const { randomUUID } = require('node:crypto');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const errorMiddleware = require('./middleware/errorMiddleware');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const eventRoutes = require('./routes/eventRoutes');
const eventWorkspaceRoutes = require('./routes/eventWorkspaceRoutes');

const app = express();
app.set('trust proxy', 1);

function allowedOrigins() {
  const configured = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map(origin => origin.trim())
    .filter(Boolean);
  const webformBase = process.env.ZAPROLL_WEBFORM_BASE_URL?.trim();
  if (webformBase) {
    try {
      configured.push(new URL(webformBase).origin);
    } catch {
      // Ignore malformed env URL during CORS initialization.
    }
  }
  return [...new Set(configured)];
}

const corsOrigins = allowedOrigins();
const corsOptions = corsOrigins.length > 0 && !corsOrigins.includes('*')
  ? {
    origin(origin, callback) {
      if (!origin || corsOrigins.includes(origin)) return callback(null, true);
      return callback(null, false);
    },
  }
  : undefined;

// Global Middleware
app.use((req, res, next) => {
  const incoming = req.get('x-request-id');
  req.requestId = (incoming && incoming.length <= 128) ? incoming : randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});
app.use(helmet());
app.use(cors(corsOptions));
app.use(morgan('dev'));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// Routes
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/event-workspace', eventWorkspaceRoutes);

// Root Route
app.get('/', (req, res) => {
  res.json({ message: 'ZapRoll API is running' });
});

// 404 Handler
app.use((req, res, next) => {
  const error = new Error(`Not Found - ${req.originalUrl}`);
  error.statusCode = 404;
  next(error);
});

// Error Middleware
app.use(errorMiddleware);

module.exports = app;
