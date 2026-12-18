import Resolver from '@forge/resolver';
import { buildTrustedContext, getForgeService, type ForgeRawContext } from './runtime';

const resolver = new Resolver();

function bind<T = unknown>(key: string, fn: (service: ReturnType<typeof getForgeService>, ctx: ReturnType<typeof buildTrustedContext>, payload: T) => Promise<unknown>) {
  resolver.define<T, unknown>(key, async ({ payload, context }) => {
    const trusted = buildTrustedContext(context as unknown as ForgeRawContext);
    return fn(getForgeService(), trusted, payload);
  });
}

bind('getSchemaStatus', (s, ctx) => s.getSchemaStatus(ctx));
bind('retryMigrations', (s, ctx) => s.retryMigrations(ctx));
bind('listRoutines', (s, ctx, p) => s.listRoutines(ctx, p as Record<string, unknown>));
bind('listJiraProjects', (s, ctx) => s.listJiraProjects(ctx));
bind('listJiraFields', (s, ctx) => s.listJiraFields(ctx));
bind('openReview', (s, ctx, p) => s.openReview(ctx, p));
bind('resolveContext', (s, ctx, p) => s.resolveContext(ctx, p));
bind('saveSetupDraft', (s, ctx, p) => s.saveSetupDraft(ctx, p));
bind('listSetupDrafts', (s, ctx, p) => s.listSetupDrafts(ctx, p));
bind('deleteSetupDraft', (s, ctx, p) => s.deleteSetupDraft(ctx, p));
bind('listPeople', (s, ctx, p) => s.listPeople(ctx, p));
bind('createRoutine', (s, ctx, p) => s.createRoutine(ctx, p));
bind('saveVersion', (s, ctx, p) => s.saveVersion(ctx, p));
bind('discoverUses', (s, ctx, p) => s.discoverUses(ctx, p));
bind('capturePage', (s, ctx, p) => s.capturePage(ctx, p));
bind('continueCapture', (s, ctx, p) => s.continueCapture(ctx, p));
bind('bindConfluenceSelection', (s, ctx, p) => s.bindConfluenceSelection(ctx, p));
bind('confirmOrigin', (s, ctx, p) => s.confirmOrigin(ctx, p));
bind('confirmUse', (s, ctx, p) => s.confirmUse(ctx, p));
bind('rehearse', (s, ctx, p) => s.rehearse(ctx, p));
bind('comparePrice', (s, ctx, p) => s.comparePrice(ctx, p));
bind('readRun', (s, ctx, p) => s.readRun(ctx, p));
bind('sealReference', (s, ctx, p) => s.sealReference(ctx, p));
bind('evaluateRun', (s, ctx, p) => s.evaluateRun(ctx, p));
bind('proposeTrial', (s, ctx, p) => s.proposeTrial(ctx, p));
bind('completeParallel', (s, ctx, p) => s.completeParallel(ctx, p));
bind('signTrial', (s, ctx, p) => s.signTrial(ctx, p));
bind('stageTrial', (s, ctx, p) => s.stageTrial(ctx, p));
bind('activateTrial', (s, ctx, p) => s.activateTrial(ctx, p));
bind('acknowledgeInstruction', (s, ctx, p) => s.acknowledgeInstruction(ctx, p));
bind('submitCheck', (s, ctx, p) => s.submitCheck(ctx, p));
bind('evaluateNow', (s, ctx, p) => s.evaluateNow(ctx, p));
bind('flagMissingUse', (s, ctx, p) => s.flagMissingUse(ctx, p));
bind('withdraw', (s, ctx, p) => s.withdraw(ctx, p));
bind('previewActions', (s, ctx, p) => s.previewActions(ctx, p));
bind('commitActions', (s, ctx, p) => s.commitActions(ctx, p));
bind('acknowledge', (s, ctx, p) => s.acknowledge(ctx, p));
bind('restore', (s, ctx, p) => s.restore(ctx, p));
bind('reconcileAction', (s, ctx, p) => s.reconcileAction(ctx, p));
bind('closeTrial', (s, ctx, p) => s.closeTrial(ctx, p));
bind('recordEffort', (s, ctx, p) => s.recordEffort(ctx, p));
bind('resetSample', (s, ctx, p) => s.resetSample(ctx, p));
bind('advanceSampleClock', (s, ctx, p) => s.advanceSampleClock(ctx, p));
bind('purgeReview', (s, ctx, p) => s.purgeReview(ctx, p));
bind('rovoPriceRequest', (s, ctx, p) => s.rovoPriceRequest(ctx, p));
bind('rovoExplainGap', (s, ctx, p) => s.rovoExplainGap(ctx, p));
bind('checkAutomationMode', (s, ctx, p) => s.checkAutomationMode(ctx, p));

export const handler = resolver.getDefinitions();
