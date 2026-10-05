/**
 * Credential scrubbing for Sentry events.
 *
 * Deliberately a standalone module with no @sentry/node import: this is the
 * code that keeps live credentials out of a third-party service, so it needs
 * to be cheaply and directly testable without pulling in the SDK's
 * OpenTelemetry instrumentation.
 *
 * Wired in as `beforeSend` by src/instrument.ts.
 */

const SENSITIVE_HEADER_RE = /^(authorization|cookie|set-cookie|x-api-signature|x-api-nonce)$/i;
const SENSITIVE_QUERY_RE = /(^|&)(secret|security_key|secure_key|signature|token|api_key|apikey|password)=[^&]*/gi;

/**
 * Sentry's built-in scrubbing doesn't know this app's header or query-param
 * names. An event carrying `x-api-signature`, or the offerwall postback
 * `secret` that networks pass in the query string, would otherwise hand a
 * working credential to Sentry.
 */
export const scrubEvent = <T extends { request?: any }>(event: T): T => {
  const request = event.request;
  if (!request) return event;

  if (request.headers) {
    for (const key of Object.keys(request.headers)) {
      if (SENSITIVE_HEADER_RE.test(key)) request.headers[key] = '[REDACTED]';
    }
  }

  if (typeof request.query_string === 'string') {
    request.query_string = request.query_string.replace(SENSITIVE_QUERY_RE, '$1$2=[REDACTED]');
  }

  // Request bodies here carry auth payloads (idToken), device fingerprints
  // and reward claims — never worth the risk of shipping off-box.
  if (request.data !== undefined) delete request.data;

  return event;
};
