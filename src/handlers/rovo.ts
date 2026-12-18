import { handleRovoExplainGap, handleRovoPriceRequest } from '../application/rovo';
import { makeCorrelationId, redactError } from '../application/errors';
import { logInvocationShape, unwrapActionPayload } from './action-shape';
import { buildTrustedContext, getForgeDependencies, type ForgeRawContext } from './runtime';

export async function priceRequestAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  logInvocationShape('rovo_price_request_action', payload, context);
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoPriceRequest(getForgeDependencies(), trusted, unwrapActionPayload(payload));
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}

export async function explainGapAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  logInvocationShape('rovo_explain_gap_action', payload, context);
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoExplainGap(getForgeDependencies(), trusted, unwrapActionPayload(payload));
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}
