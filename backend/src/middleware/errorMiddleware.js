const errorMiddleware = (err, req, res, next) => {
  const statusCode = err.statusCode || (/^PT[45][0-9]{2}$/.test(err.code) ? Number(err.code.slice(2)) : 500);
  const message = statusCode >= 500 && !err.statusCode ? 'Internal Server Error' : (err.message || 'Internal Server Error');

  if (statusCode >= 500) {
    console.error(JSON.stringify({
      level: 'error',
      requestId: req.requestId,
      method: req.method,
      path: req.originalUrl?.split('?')[0],
      statusCode,
      code: err.code || 'INTERNAL_ERROR',
      message: err.message,
      ...(err.stack && { stack: err.stack }),
    }));
  }

  res.status(statusCode).json({
    status: 'error',
    statusCode,
    message,
    ...(req.requestId && statusCode >= 500 && { requestId: req.requestId }),
    ...(process.env.NODE_ENV === 'development' && { stack: err.stack }),
  });
};

module.exports = errorMiddleware;
