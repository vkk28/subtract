import type { ErrorPayload } from '@subtract/contracts';

interface ErrorBannerProps {
  error: ErrorPayload | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function ErrorBanner({ error, onDismiss, onRetry }: ErrorBannerProps) {
  if (!error) return null;
  return (
    <div className="callout callout--danger section-gap" role="alert" aria-live="assertive" data-testid="error-banner">
      <div className="row row--between">
        <div>
          <strong>{error.code}:</strong> {error.message}
          {error.nextAction ? <div className="muted" style={{ marginTop: 2 }}>{error.nextAction}</div> : null}
          <div className="mono muted" style={{ marginTop: 2 }}>Reference: {error.correlationId}</div>
        </div>
        <div className="row">
          {error.retryable && onRetry ? (
            <button type="button" className="btn btn--sm" onClick={onRetry}>
              Retry
            </button>
          ) : null}
          <button type="button" className="btn btn--sm btn--subtle" onClick={onDismiss} aria-label="Dismiss error message">
            Dismiss
          </button>
        </div>
      </div>
    </div>
  );
}
