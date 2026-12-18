import { handleCheckAutomationMode } from '../application/automation';
import { buildTrustedContext, getForgeDependencies, type ForgeRawContext } from './runtime';

export async function automationModeAction(payload: unknown, context?: ForgeRawContext) {
  const trusted = buildTrustedContext(context);
  return handleCheckAutomationMode(getForgeDependencies(), trusted, payload);
}
