import type { ErrorPayload } from './errors';
import type { EnvironmentMode } from './domain';

export const ENGINE_VERSION = '1.0.0';
export const SCHEMA_VERSION = 1;

export interface CommandResultMeta {
  revision: number;
  mode: EnvironmentMode;
  evidenceStatus: 'COMPLETE' | 'INCOMPLETE' | 'PARTIAL_ACCESS' | 'HYPOTHETICAL' | 'PENDING';
  nextActions: string[];
  correlationId: string;
  now: string;
  schemaReady: boolean;
}

export type CommandResponse<T> =
  | {
      ok: true;
      data: T;
      meta: CommandResultMeta;
    }
  | {
      ok: false;
      error: ErrorPayload;
      meta?: Partial<CommandResultMeta>;
    };

export const RESOLVER_COMMANDS = [
  'listRoutines',
  'openReview',
  'createRoutine',
  'saveVersion',
  'discoverUses',
  'capturePage',
  'continueCapture',
  'bindConfluenceSelection',
  'confirmOrigin',
  'confirmUse',
  'rehearse',
  'comparePrice',
  'readRun',
  'evidencePage',
  'sealReference',
  'evaluateRun',
  'proposeTrial',
  'completeParallel',
  'signTrial',
  'stageTrial',
  'activateTrial',
  'acknowledgeInstruction',
  'submitCheck',
  'flagMissingUse',
  'withdraw',
  'previewActions',
  'commitActions',
  'acknowledge',
  'restore',
  'reconcileAction',
  'closeTrial',
  'recordEffort',
  'resetSample',
  'advanceSampleClock',
  'purgeReview',
  'getSchemaStatus',
  'retryMigrations',
  'rovoPriceRequest',
  'rovoExplainGap',
  'checkAutomationMode',
  'evaluateNow',
  'listJiraProjects',
  'listJiraFields',
  'resolveContext',
  'saveSetupDraft',
  'listSetupDrafts',
  'deleteSetupDraft',
  'listPeople',
  'exitParallel',
  'saveValidationPlan',
  'proposeBinding',
  'confirmBinding',
  'previewWording',
  'recheckBindings',
  'findPassage',
  'proposeSharedLink',
  'confirmSharedLink',
  'getRetirementReport',
  'proposeReplacement',
  'startReplacement',
  'recordReplacementObservation',
  'listReplacements',
  'listSharedTasks',
  'getMyWork',
  'reportStillUse',
  'resolveConcern',
  'detectChanges',
  'suggestRoutines',
  'previewSource',
  'archiveReview',
  'restoreArchived',
  'previewPurge',
  'runRetention',
  'importWorklogs',
  'getBreakEven',
  'createDecisionRecord',
  'getDecisionRecord',
  'listDecisionRecords',
  'recordAdjudication',
  'listAdjudications',
  'createSandboxRoutine',
  'previewColdStart',
  'rehearseFailure',
] as const;

export type ResolverCommand = (typeof RESOLVER_COMMANDS)[number];
