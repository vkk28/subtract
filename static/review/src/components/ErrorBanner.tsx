import type { ErrorPayload } from '@subtract/contracts';
import { describeError } from './actions.js';

interface ErrorBannerProps {
  error: ErrorPayload | null;
  onDismiss: () => void;
  onRetry?: () => void;
}

export function ErrorBanner({ error, onDismiss, onRetry }: ErrorBannerProps) {
  if (!error) return null;
  const d = describeError(error);
  return (
    <div className="callout callout--danger section-gap" role="alert" data-testid="error-banner">
      <div className="row row--between">
        <div>
          <strong>{d.headline}</strong> {error.message}
          {d.hint ? <div className="muted" style={{ marginTop: 2 }}>{d.hint}</div> : null}
          <details className="disclosure">
            <summary>Diagnostics</summary>
            <div className="mono muted">Code {error.code} · reference {error.correlationId}</div>
          </details>
        </div>
        <div className="row">
          {d.retryable && onRetry ? (
            <button type="button" className="btn btn--sm" onClick={onRetry}>Try again</button>
          ) : null}
          <button type="button" className="btn btn--sm btn--subtle" onClick={onDismiss}>Dismiss</button>
        </div>
      </div>
    </div>
  );
}
