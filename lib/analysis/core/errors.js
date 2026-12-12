/** Error types that cross the worker boundary with a stable `code`. */

export class AnalysisError extends Error {
  /**
   * @param {string} code - stable machine-readable code
   * @param {string} message - plain-language explanation
   * @param {object} [details]
   */
  constructor(code, message, details) {
    super(message);
    this.name = 'AnalysisError';
    this.code = code;
    if (details !== undefined) this.details = details;
  }
}

export class CancelledError extends AnalysisError {
  constructor(message = 'The analysis was cancelled.') {
    super('cancelled', message);
    this.name = 'CancelledError';
  }
}

export class ValidationError extends AnalysisError {
  constructor(message, details) {
    super('invalid_request', message, details);
    this.name = 'ValidationError';
  }
}

/** Plain-object form for postMessage / JSON. */
export function serializeError(error) {
  if (error && typeof error === 'object') {
    return {
      name: error.name || 'Error',
      code: error.code || 'internal_error',
      message: error.message || String(error),
      details: error.details,
    };
  }
  return { name: 'Error', code: 'internal_error', message: String(error) };
}

/** Rebuilds an error thrown in another context. */
export function deserializeError(payload) {
  if (!payload) return new AnalysisError('internal_error', 'Unknown error');
  if (payload.code === 'cancelled') return new CancelledError(payload.message);
  if (payload.code === 'invalid_request') return new ValidationError(payload.message, payload.details);
  const error = new AnalysisError(payload.code || 'internal_error', payload.message, payload.details);
  if (payload.name) error.name = payload.name;
  return error;
}
