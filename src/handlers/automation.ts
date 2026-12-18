import { handleCheckAutomationMode } from '../application/automation';
import { logInvocationShape, unwrapActionPayload } from './action-shape';
import { buildTrustedContext, getForgeDependencies, type ForgeRawContext } from './runtime';

export async function automationModeAction(payload: unknown, context?: ForgeRawContext) {
  logInvocationShape('automation_mode_action', payload, context);
  const trusted = buildTrustedContext(context);
  const result = await handleCheckAutomationMode(getForgeDependencies(), trusted, unwrapActionPayload(payload));
  console.info(JSON.stringify({ level: 'info', event: 'automation_mode_result', mode: result.mode, verified: result.verified }));
  return result;
}
