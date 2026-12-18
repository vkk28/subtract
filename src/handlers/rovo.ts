import { handleRovoExplainGap, handleRovoPriceRequest } from '../application/rovo';
import { makeCorrelationId, redactError } from '../application/errors';
import { buildTrustedContext, getForgeDependencies, type ForgeRawContext } from './runtime';

export async function priceRequestAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoPriceRequest(getForgeDependencies(), trusted, payload);
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}

export async function explainGapAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoExplainGap(getForgeDependencies(), trusted, payload);
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}
