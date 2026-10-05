import * as Sentry from '@sentry/react-native';

/**
 * Crash and error reporting.
 *
 * Before this, an uncaught render error showed the ErrorBoundary's "Something
 * went wrong" screen and called console.error — which goes nowhere in a
 * release build. Production crashes were entirely invisible to the team.
 *
 * Completely inert without EXPO_PUBLIC_SENTRY_DSN, so development and any
 * build that hasn't configured a DSN behave exactly as before.
 *
 * Note this needs a native rebuild (EAS) to take effect — the Expo config
 * plugin wires up the native crash handlers at build time.
 */

const DSN = process.env.EXPO_PUBLIC_SENTRY_DSN;

export const errorReportingEnabled = Boolean(DSN);

/**
 * Header/field names whose values must never leave the device. The API client
 * signs every request, and those signatures plus the bearer token are exactly
 * what an attacker would need.
 */
const SENSITIVE_KEY_RE = /^(authorization|cookie|x-api-signature|x-api-nonce|idtoken|token|password|secret)$/i;

const scrubHeaders = (headers: Record<string, unknown> | undefined) => {
  if (!headers) return;
  for (const key of Object.keys(headers)) {
    if (SENSITIVE_KEY_RE.test(key)) headers[key] = '[REDACTED]';
  }
};

export const initErrorReporting = () => {
  if (!DSN) return;

  Sentry.init({
    dsn: DSN,
    environment: process.env.EXPO_PUBLIC_ENV || (__DEV__ ? 'development' : 'production'),

    // Off by default: this is a high-volume consumer app and traces cost far
    // more than they're worth here. Raise deliberately if investigating perf.
    tracesSampleRate: Number(process.env.EXPO_PUBLIC_SENTRY_TRACES_SAMPLE_RATE || 0),

    // Never attach screenshots or view hierarchies — this app renders wallet
    // balances, payout destinations and delivery addresses.
    attachScreenshot: false,
    attachViewHierarchy: false,
    sendDefaultPii: false,

    beforeSend(event) {
      scrubHeaders(event.request?.headers as Record<string, unknown> | undefined);
      if (event.request?.data) delete event.request.data;
      // Keep the user id for triage, drop contact details.
      if (event.user) {
        event.user = { id: event.user.id };
      }
      return event;
    },

    beforeBreadcrumb(breadcrumb) {
      // Axios breadcrumbs include full URLs; strip query strings so a signed
      // request's params never ride along.
      if (breadcrumb.category === 'xhr' || breadcrumb.category === 'fetch') {
        const url = breadcrumb.data?.url;
        if (typeof url === 'string') {
          breadcrumb.data = { ...breadcrumb.data, url: url.split('?')[0] };
        }
      }
      return breadcrumb;
    },
  });
};

/**
 * Associates subsequent events with a user, for triage only. Called on login
 * and cleared on logout.
 */
export const setErrorReportingUser = (userId: number | null) => {
  if (!DSN) return;
  Sentry.setUser(userId === null ? null : { id: String(userId) });
};

/**
 * Reports a caught error that the app handled but shouldn't have hit.
 */
export const reportError = (error: unknown, context?: Record<string, unknown>) => {
  if (!DSN) {
    if (__DEV__) console.error('[reportError]', error, context);
    return;
  }
  Sentry.captureException(error, context ? { extra: context } : undefined);
};
