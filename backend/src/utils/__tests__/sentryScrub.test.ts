// Sentry ships events to a third-party service, so the scrubbing that keeps
// credentials out of them is security-relevant code, not plumbing. These
// tests pin it.

import { scrubEvent } from '../sentryScrub';

describe('scrubEvent', () => {
  it('redacts credential-bearing headers regardless of casing', () => {
    const event = scrubEvent({
      request: {
        headers: {
          Authorization: 'Bearer real.jwt.value',
          'X-API-Signature': 'deadbeef',
          'x-api-nonce': 'abc123',
          Cookie: 'session=secret',
          'user-agent': 'ReelFlow/1.1',
          'x-request-id': 'req-1',
        },
      },
    });

    expect(event.request.headers.Authorization).toBe('[REDACTED]');
    expect(event.request.headers['X-API-Signature']).toBe('[REDACTED]');
    expect(event.request.headers['x-api-nonce']).toBe('[REDACTED]');
    expect(event.request.headers.Cookie).toBe('[REDACTED]');
    // Non-sensitive headers are diagnostics worth keeping.
    expect(event.request.headers['user-agent']).toBe('ReelFlow/1.1');
    expect(event.request.headers['x-request-id']).toBe('req-1');
  });

  it('redacts the offerwall postback secret from the query string', () => {
    const event = scrubEvent({
      request: { query_string: 'secret=live-postback-token&user_id=42&amount=100' },
    });

    expect(event.request.query_string).not.toContain('live-postback-token');
    expect(event.request.query_string).toBe('secret=[REDACTED]&user_id=42&amount=100');
  });

  it('redacts every sensitive query param name the backend accepts', () => {
    const event = scrubEvent({
      request: { query_string: 'security_key=a&secure_key=b&signature=c&token=d&api_key=e&password=f&keep=yes' },
    });

    expect(event.request.query_string).toBe(
      'security_key=[REDACTED]&secure_key=[REDACTED]&signature=[REDACTED]&token=[REDACTED]&api_key=[REDACTED]&password=[REDACTED]&keep=yes',
    );
  });

  it('drops the request body entirely', () => {
    const event = scrubEvent({
      request: { data: { idToken: 'a-real-google-id-token', playIntegrityToken: 'x' } },
    });

    expect(event.request.data).toBeUndefined();
  });

  it('is a no-op for events with no request context', () => {
    expect(() => scrubEvent({})).not.toThrow();
    expect(scrubEvent({ request: undefined })).toEqual({ request: undefined });
  });

});
