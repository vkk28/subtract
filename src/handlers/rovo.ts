import { handleRovoExplainGap, handleRovoPriceRequest } from '../application/rovo';
import { makeCorrelationId, redactError } from '../application/errors';
import { logInvocationShape, unwrapActionPayload } from './action-shape';
import { buildTrustedContext, getForgeDependencies, type ForgeRawContext } from './runtime';

/** Action inputs arrive as strings; ad hoc dates are comma-separated. */
function normalizeActionInputs(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const o = { ...(raw as Record<string, unknown>) };
  for (const k of Object.keys(o)) if (o[k] === '' || o[k] === null) delete o[k];
  if (typeof o.requirementIds === 'string') o.requirementIds = o.requirementIds.split(',').map(id=>id.trim()).filter(Boolean);
  if (typeof o.dates === 'string') o.dates = o.dates.split(',').map((d) => d.trim()).filter(Boolean);
  if (typeof o.cadence === 'string') o.cadence = o.cadence.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (typeof o.changeMode === 'string') o.changeMode = o.changeMode.trim().toUpperCase();
  return o;
}
export async function priceRequestAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  logInvocationShape('rovo_price_request_action', payload, context);
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoPriceRequest(getForgeDependencies(), trusted, normalizeActionInputs(unwrapActionPayload(payload)));
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}

export async function explainGapAction(payload: unknown, context?: ForgeRawContext): Promise<unknown> {
  const correlationId = makeCorrelationId();
  logInvocationShape('rovo_explain_gap_action', payload, context);
  try {
    const trusted = buildTrustedContext(context);
    return await handleRovoExplainGap(getForgeDependencies(), trusted, normalizeActionInputs(unwrapActionPayload(payload)));
  } catch (err) {
    return { ok: false, error: redactError(err, correlationId) };
  }
}
