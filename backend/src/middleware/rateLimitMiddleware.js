/**
 * Lightweight sliding-window in-memory rate limiter for public endpoints.
 * Keeps memory bounded by pruning expired entries when the store grows.
 */
function createRateLimiter({ windowMs = 60_000, max = 60, message = 'Too many requests. Please try again shortly.' } = {}) {
  const hits = new Map();

  function prune(now) {
    for (const [key, entry] of hits) {
      if (entry.resetAt <= now) hits.delete(key);
    }
  }

  return function rateLimit(req, res, next) {
    if (process.env.NODE_ENV === 'test') return next();
    const now = Date.now();
    if (hits.size > 5000) prune(now);

    const forwarded = req.headers['x-forwarded-for'];
    const clientIp = (typeof forwarded === 'string' ? forwarded.split(',')[0].trim() : '') || req.ip || 'unknown';
    const key = `${clientIp}:${req.baseUrl}${req.path}`;
    const current = hits.get(key);

    if (!current || current.resetAt <= now) {
      hits.set(key, { count: 1, resetAt: now + windowMs });
      res.set('X-RateLimit-Limit', String(max));
      res.set('X-RateLimit-Remaining', String(Math.max(0, max - 1)));
      return next();
    }

    current.count += 1;
    const remaining = Math.max(0, max - current.count);
    res.set('X-RateLimit-Limit', String(max));
    res.set('X-RateLimit-Remaining', String(remaining));

    if (current.count > max) {
      res.set('Retry-After', String(Math.ceil((current.resetAt - now) / 1000)));
      return res.status(429).json({ status: 'error', message });
    }
    return next();
  };
}

module.exports = { createRateLimiter };
