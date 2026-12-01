const crypto = require('crypto');
const supabase = require('../config/supabase');
const { isAuthRetryableFetchError } = require('@supabase/supabase-js');

const TOKEN_CACHE_TTL_MS = 30_000;
const TOKEN_CACHE_MAX_SIZE = 500;
const verifiedTokenCache = new Map();

function jwtExpMs(token) {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return Infinity;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return typeof payload.exp === 'number' ? payload.exp * 1000 : Infinity;
  } catch {
    return Infinity;
  }
}

function tokenCacheKey(token) {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Middleware to protect routes by verifying the Supabase JWT.
 * Expects 'Authorization: Bearer <token>' header.
 */
const authMiddleware = async (req, res, next) => {
  const authHeader = req.headers.authorization;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({
      status: 'error',
      message: 'No token provided. Authorization denied.'
    });
  }

  const token = authHeader.split(' ')[1];
  const useCache = process.env.NODE_ENV !== 'test';
  const cacheKey = useCache ? tokenCacheKey(token) : '';

  if (useCache) {
    const cached = verifiedTokenCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      req.user = cached.user;
      return next();
    }
    if (cached) verifiedTokenCache.delete(cacheKey);
  }

  try {
    // Verify the user with Supabase
    const { data: { user }, error } = await supabase.auth.getUser(token);

    if (error && (isAuthRetryableFetchError(error) || error.status === 429 || error.status >= 500)) {
      return res.status(503).json({
        status: 'error',
        code: 'auth_unavailable',
        message: 'Could not reach the sign-in service. Try again in a moment.'
      });
    }

    if (error || !user) {
      return res.status(401).json({
        status: 'error',
        code: 'invalid_access_token',
        message: 'Invalid or expired token.'
      });
    }

    if (useCache) {
      const expiresAt = Math.min(Date.now() + TOKEN_CACHE_TTL_MS, jwtExpMs(token));
      if (expiresAt > Date.now()) {
        if (verifiedTokenCache.size >= TOKEN_CACHE_MAX_SIZE) {
          verifiedTokenCache.delete(verifiedTokenCache.keys().next().value);
        }
        verifiedTokenCache.set(cacheKey, { user, expiresAt });
      }
    }

    // Attach user to request object
    req.user = user;
    next();
  } catch (err) {
    console.error('Auth Middleware Error:', err);
    res.status(500).json({
      status: 'error',
      message: 'Internal server error during authentication.'
    });
  }
};

module.exports = authMiddleware;
