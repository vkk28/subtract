import type {
  BaselineState,
  ChoiceGroup,
  EvidenceRoute,
  EventRecord,
  PeriodSpec,
  PeriodWindow,
  Requirement,
  RoutineConfig,
  SourceRule,
  Subject,
  TargetedResponse,
  WorkStep,
} from '@subtract/contracts';

/**
 * Raw synthetic fixture from SUBTRACT_IMPLEMENTATION_PLAN.md §7.
 * Strictly excludes the `reference` array (stored separately in commercial-reference.ts).
 */
export interface RawCommercialFixture {
  zone: string;
  cutoff: string;
  delivery: string;
  openingDate: string;
  fullMinutes: number;
  checkMinutes: number;
  deliveryMinutes: {
    both: number;
    slide: number;
    digest: number;
    snapshot: number;
    history: number;
  };
  dependentDateRegions: string[];
  items: ReadonlyArray<readonly [string, string, string, string, string]>;
  weeks: ReadonlyArray<readonly [string, ReadonlyArray<readonly [string, string, string, string]>]>;
  localReplyOverrides: ReadonlyArray<readonly [string, string, ReadonlyArray<string>]>;
}

export const COMMERCIAL_FIXTURE_INPUT: RawCommercialFixture = {
  zone: 'UTC',
  cutoff: '13:00',
  delivery: '17:00',
  openingDate: '2026-10-09',
  fullMinutes: 60,
  checkMinutes: 15,
  deliveryMinutes: { both: 30, slide: 15, digest: 15, snapshot: 10, history: 45 },
  dependentDateRegions: ['west'],
  items: [
    ['PROJ-101', 'Maple', 'north', 'Green', '2026-12-10'],
    ['PROJ-102', 'Beacon', 'south', 'Green', '2026-12-14'],
    ['PROJ-103', 'Oak', 'east', 'Green', '2026-12-15'],
    ['PROJ-104', 'Harbor', 'west', 'Green', '2026-12-11'],
    ['PROJ-105', 'Willow', 'central', 'Green', '2026-12-21'],
  ],
  weeks: [
    [
      '2026-10-16',
      [
        ['2026-10-12', 'PROJ-101', 'status', 'Blocked'],
        ['2026-10-13', 'PROJ-104', 'status', 'Blocked'],
        ['2026-10-15', 'PROJ-104', 'status', 'Green'],
      ],
    ],
    [
      '2026-10-23',
      [
        ['2026-10-19', 'PROJ-101', 'status', 'Green'],
        ['2026-10-21', 'PROJ-102', 'status', 'Blocked'],
        ['2026-10-22', 'PROJ-105', 'status', 'Blocked'],
      ],
    ],
    [
      '2026-10-30',
      [
        ['2026-10-26', 'PROJ-102', 'status', 'Green'],
        ['2026-10-27', 'PROJ-105', 'status', 'Green'],
        ['2026-10-28', 'PROJ-103', 'status', 'Blocked'],
        ['2026-10-29', 'PROJ-103', 'status', 'Green'],
      ],
    ],
    [
      '2026-11-06',
      [
        ['2026-11-02', 'PROJ-103', 'status', 'Blocked'],
        ['2026-11-04', 'PROJ-104', 'status', 'Blocked'],
      ],
    ],
    [
      '2026-11-13',
      [
        ['2026-11-09', 'PROJ-103', 'status', 'Green'],
        ['2026-11-11', 'PROJ-105', 'status', 'Blocked'],
        ['2026-11-12', 'PROJ-104', 'status', 'Green'],
      ],
    ],
    [
      '2026-11-20',
      [
        ['2026-11-16', 'PROJ-105', 'status', 'Green'],
        ['2026-11-19', 'PROJ-101', 'status', 'Blocked'],
      ],
    ],
    [
      '2026-11-27',
      [
        ['2026-11-23', 'PROJ-101', 'status', 'Green'],
        ['2026-11-25', 'PROJ-102', 'status', 'Blocked'],
      ],
    ],
    [
      '2026-12-04',
      [
        ['2026-11-30', 'PROJ-105', 'status', 'Blocked'],
        ['2026-12-02', 'PROJ-104', 'promised', '2026-12-18'],
        ['2026-12-03', 'PROJ-105', 'status', 'Green'],
      ],
    ],
  ],
  localReplyOverrides: [['2026-12-04', 'west', ['PROJ-104']]],
};

export const SAMPLE_ACTORS = {
  coordinator: { actorId: 'sample:actor:coord-ops', displayName: 'Jordan (Operations Coordinator)' },
  execCoord: { actorId: 'sample:actor:coord-exec', displayName: 'Sam (Leadership Coordinator)' },
  north: { actorId: 'sample:actor:lead-north', displayName: 'Liam (North Lead)' },
  south: { actorId: 'sample:actor:lead-south', displayName: 'Priya (South Lead)' },
  east: { actorId: 'sample:actor:lead-east', displayName: 'Noah (East Lead)' },
  west: { actorId: 'sample:actor:lead-west', displayName: 'Maya (West Lead)' },
  central: { actorId: 'sample:actor:lead-central', displayName: 'Elena (Central Lead)' },
  accountLead: { actorId: 'sample:actor:acct-lead', displayName: 'Devon (Account Lead)' },
  finance: { actorId: 'sample:actor:finance-lead', displayName: 'Claire (Finance Close Owner)' },
  backup: { actorId: 'sample:actor:ops-backup', displayName: 'Taylor (Operations Backup)' },
  evaluator: { actorId: 'sample:actor:evaluator', displayName: 'Morgan (Independent Evaluator)' },
  restricted: { actorId: 'sample:actor:viewer-restricted', displayName: 'Casey (Restricted Viewer)' },
} as const;

export const REGION_META: Record<string, { label: string; ownerId: string; ownerFirstName: string }> = {
  north: { label: 'North', ownerId: SAMPLE_ACTORS.north.actorId, ownerFirstName: 'Liam' },
  south: { label: 'South', ownerId: SAMPLE_ACTORS.south.actorId, ownerFirstName: 'Priya' },
  east: { label: 'East', ownerId: SAMPLE_ACTORS.east.actorId, ownerFirstName: 'Noah' },
  west: { label: 'West', ownerId: SAMPLE_ACTORS.west.actorId, ownerFirstName: 'Maya' },
  central: { label: 'Central', ownerId: SAMPLE_ACTORS.central.actorId, ownerFirstName: 'Elena' },
};

export const DEFAULT_REGIONS = ['north', 'south', 'east', 'west', 'central'] as const;

function isLastFridayOfMonthUtc(localDate: string): boolean {
  const d = new Date(`${localDate}T00:00:00Z`);
  const next = new Date(d.getTime() + 7 * 86_400_000);
  return next.getUTCMonth() !== d.getUTCMonth();
}

export interface BuildCommercialOptions {
  routineId?: string;
  fixture?: RawCommercialFixture;
  regions?: ReadonlyArray<string>;
  dependentDateRegions?: ReadonlyArray<string>;
  unknownDateRegions?: ReadonlyArray<string>;
  fullMinutes?: number;
  checkMinutes?: number;
  historyMinutes?: number;
  snapshotMinutes?: number;
  unavailableSteps?: ReadonlyArray<string>;
  requireWestJiraDateDeliverable?: boolean;
  itemRenames?: Record<string, { id?: string; key?: string; label?: string }>;
  scopeRenames?: Record<string, string>;
  reverseItems?: boolean;
  includeSampleDiscovery?: boolean;
  /** Default false so baseline commercial fixture covers both ordinary & close via closeOnly. */
  financeEveryFriday?: boolean;
}

export interface CommercialBundle {
  config: RoutineConfig;
  baseline: BaselineState;
  events: EventRecord[];
  responses: TargetedResponse[];
  periods: PeriodWindow[];
  periodSpecs: PeriodSpec[];
}

export function buildCommercialBundle(opts: BuildCommercialOptions = {}): CommercialBundle {
  const fx = opts.fixture ?? COMMERCIAL_FIXTURE_INPUT;
  const regions = opts.regions ? [...opts.regions] : [...DEFAULT_REGIONS];
  const depSet = new Set(opts.dependentDateRegions ?? fx.dependentDateRegions);
  const unkSet = new Set(opts.unknownDateRegions ?? []);
  const unavailSet = new Set(opts.unavailableSteps ?? []);
  const fullMinutes = opts.fullMinutes ?? fx.fullMinutes;
  const checkMinutes = opts.checkMinutes ?? fx.checkMinutes;
  const historyMinutes = opts.historyMinutes ?? fx.deliveryMinutes.history;
  const snapshotMinutes = opts.snapshotMinutes ?? fx.deliveryMinutes.snapshot;
  const slideMinutes = fx.deliveryMinutes.slide;
  const digestMinutes = fx.deliveryMinutes.digest;
  const routineId = opts.routineId ?? 'sample:routine:commercial-friday';

  const scopes = regions.map((r) => {
    const meta = REGION_META[r];
    return {
      id: r,
      label: opts.scopeRenames?.[r] ?? meta?.label ?? r.charAt(0).toUpperCase() + r.slice(1),
      ownerId: meta?.ownerId ?? `sample:actor:lead-${r}`,
    };
  });

  const participants = [
    {
      actorId: SAMPLE_ACTORS.coordinator.actorId,
      displayName: SAMPLE_ACTORS.coordinator.displayName,
      roles: ['COORDINATOR', 'EVALUATOR'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [],
    },
    {
      actorId: SAMPLE_ACTORS.execCoord.actorId,
      displayName: SAMPLE_ACTORS.execCoord.displayName,
      roles: ['COORDINATOR'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [],
    },
    ...scopes.map((s) => ({
      actorId: s.ownerId!,
      displayName: REGION_META[s.id]
        ? SAMPLE_ACTORS[s.id as keyof typeof SAMPLE_ACTORS].displayName
        : `${s.label} Lead`,
      roles: ['PRODUCER'] as const,
      scopes: [s.id],
      disclosureLevel: 'SCOPE_ONLY' as const,
      available: true,
      isBackupFor: [],
    })),
    {
      actorId: SAMPLE_ACTORS.accountLead.actorId,
      displayName: SAMPLE_ACTORS.accountLead.displayName,
      roles: ['RECIPIENT'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [],
    },
    {
      actorId: SAMPLE_ACTORS.finance.actorId,
      displayName: SAMPLE_ACTORS.finance.displayName,
      roles: ['FINANCE', 'RECIPIENT'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [],
    },
    {
      actorId: SAMPLE_ACTORS.backup.actorId,
      displayName: SAMPLE_ACTORS.backup.displayName,
      roles: ['BACKUP'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [SAMPLE_ACTORS.coordinator.actorId],
    },
    {
      actorId: SAMPLE_ACTORS.evaluator.actorId,
      displayName: SAMPLE_ACTORS.evaluator.displayName,
      roles: ['EVALUATOR'] as const,
      scopes: [...regions],
      disclosureLevel: 'SHARED_SUMMARY' as const,
      available: true,
      isBackupFor: [],
    },
    {
      actorId: SAMPLE_ACTORS.restricted.actorId,
      displayName: SAMPLE_ACTORS.restricted.displayName,
      roles: ['VIEWER'] as const,
      scopes: [],
      disclosureLevel: 'PUBLIC_PROJECT' as const,
      available: true,
      isBackupFor: [],
    },
  ].map((p) => ({ ...p, roles: [...p.roles] }));

  const steps: WorkStep[] = [
    {
      id: 'step-orig-slide',
      label: 'Compile leadership slide',
      description: 'Original weekly slide deck assembled from all five regional update packs.',
      owner: SAMPLE_ACTORS.execCoord.actorId,
      role: 'COORDINATOR',
      minutes: slideMinutes,
      elapsedMinutes: slideMinutes,
      prerequisiteIds: [],
      available: !unavailSet.has('step-orig-slide'),
      isCurrent: true,
      kind: 'ORIGINAL_OUTPUT',
      audience: ['exec'],
      factOutputs: ['output:slide'],
      setupMinutes: 0,
    },
    {
      id: 'step-orig-digest',
      label: 'Compile operations digest',
      description: 'Original weekly operations digest assembled from all five regional update packs.',
      owner: SAMPLE_ACTORS.coordinator.actorId,
      role: 'COORDINATOR',
      minutes: digestMinutes,
      elapsedMinutes: digestMinutes,
      prerequisiteIds: [],
      available: !unavailSet.has('step-orig-digest'),
      isCurrent: true,
      kind: 'ORIGINAL_OUTPUT',
      audience: ['ops'],
      factOutputs: ['output:digest'],
      setupMinutes: 0,
    },
    {
      id: 'step-delivery-snapshot',
      label: 'Publish shared reviewed snapshot',
      description: '10-minute summary combining current Jira blocked status with answers supplied by retained packs or checks.',
      owner: SAMPLE_ACTORS.coordinator.actorId,
      role: 'COORDINATOR',
      minutes: snapshotMinutes,
      elapsedMinutes: snapshotMinutes,
      prerequisiteIds: [],
      available: !unavailSet.has('step-delivery-snapshot'),
      isCurrent: false,
      kind: 'DELIVERY',
      audience: ['exec', 'ops'],
      factOutputs: ['output:snapshot'],
      instructionTemplate: 'Compile the shared reviewed list of blocked campaigns and promised-date changes from retained checks/packs.',
      setupMinutes: 0,
    },
    {
      id: 'step-delivery-history',
      label: 'Shared Jira history review',
      description: '45-minute review of Jira blocked status, supported Jira date edits, and any retained local answers.',
      owner: SAMPLE_ACTORS.coordinator.actorId,
      role: 'COORDINATOR',
      minutes: historyMinutes,
      elapsedMinutes: historyMinutes,
      prerequisiteIds: [],
      available: !unavailSet.has('step-delivery-history'),
      isCurrent: false,
      kind: 'DELIVERY',
      audience: ['exec', 'ops'],
      factOutputs: ['output:history'],
      instructionTemplate: 'Review Jira changelog for supported promised-date edits plus any retained regional check replies.',
      setupMinutes: 0,
    },
  ];

  const choiceGroups: ChoiceGroup[] = [
    {
      id: 'delivery',
      label: 'Delivery method',
      kind: 'DELIVERY',
      options: [
        {
          id: 'both',
          label: 'Both originals (slide + digest)',
          mode: 'delivery',
          stepIds: ['step-orig-slide', 'step-orig-digest'],
          isOriginalOutput: true,
          requiresGroupModes: { '*': 'full' },
          isBaseline: true,
          deliveryMethod: 'both',
        },
        {
          id: 'slide',
          label: 'Leadership slide only',
          mode: 'delivery',
          stepIds: ['step-orig-slide'],
          isOriginalOutput: true,
          requiresGroupModes: { '*': 'full' },
          isBaseline: false,
          deliveryMethod: 'slide',
        },
        {
          id: 'digest',
          label: 'Operations digest only',
          mode: 'delivery',
          stepIds: ['step-orig-digest'],
          isOriginalOutput: true,
          requiresGroupModes: { '*': 'full' },
          isBaseline: false,
          deliveryMethod: 'digest',
        },
        {
          id: 'snapshot',
          label: 'Shared snapshot (10 min)',
          mode: 'delivery',
          stepIds: ['step-delivery-snapshot'],
          isOriginalOutput: false,
          requiresGroupModes: {},
          isBaseline: false,
          deliveryMethod: 'snapshot',
        },
        {
          id: 'history',
          label: 'Shared history review (45 min)',
          mode: 'delivery',
          stepIds: ['step-delivery-history'],
          isOriginalOutput: false,
          requiresGroupModes: {},
          isBaseline: false,
          deliveryMethod: 'history',
        },
      ],
    },
  ];

  const sourceRules: SourceRule[] = [];
  const routes: EvidenceRoute[] = [];
  const requirements: Requirement[] = [];

  for (const scope of scopes) {
    const r = scope.id;
    const rLabel = scope.label;
    const ownerId = scope.ownerId!;
    const firstName = REGION_META[r]?.ownerFirstName ?? rLabel;
    const fullId = `step-full-${r}`;
    const checkId = `step-check-${r}`;
    const isDep = depSet.has(r);
    const isUnk = unkSet.has(r);

    steps.push(
      {
        id: fullId,
        label: `${rLabel} full update pack`,
        description: `Complete one-hour regional update pack prepared by ${firstName}, including detailed campaign status and date notes.`,
        owner: ownerId,
        role: 'PRODUCER',
        scope: r,
        minutes: fullMinutes,
        elapsedMinutes: fullMinutes,
        prerequisiteIds: [],
        available: !unavailSet.has(fullId),
        isCurrent: true,
        kind: 'PREP',
        audience: ['exec', 'ops', 'finance'],
        factOutputs: [`full-pack:${r}`, `moved:${r}`],
        instructionTemplate: `${firstName}, prepare the full ${rLabel} regional update pack before cutoff.`,
        setupMinutes: 0,
      },
      {
        id: checkId,
        label: `${rLabel} focused date check`,
        description: `Targeted 15-minute question confirming which ${rLabel} customers had a promised date change.`,
        owner: ownerId,
        role: 'PRODUCER',
        scope: r,
        minutes: checkMinutes,
        elapsedMinutes: checkMinutes,
        prerequisiteIds: [],
        available: !unavailSet.has(checkId),
        isCurrent: false,
        kind: 'CHECK',
        audience: ['exec', 'ops'],
        factOutputs: [`moved:${r}`],
        instructionTemplate: `${firstName}, which ${rLabel} customers had a promised date change this week, including changes later reversed? Check the account log and provide the permitted references, or confirm there were none.`,
        setupMinutes: 0,
      },
    );

    choiceGroups.push({
      id: `scope:${r}`,
      label: `${rLabel} input`,
      kind: 'SCOPE_INPUT',
      scope: r,
      options: [
        { id: 'skip', label: 'Skip', mode: 'skip', stepIds: [], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false },
        { id: 'check', label: 'Focused check', mode: 'check', stepIds: [checkId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false },
        { id: 'full', label: 'Full pack', mode: 'full', stepIds: [fullId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: true },
      ],
    });

    sourceRules.push(
      {
        id: `rule-status-${r}`,
        field: 'status',
        scope: r,
        origin: 'INDEPENDENT',
        requiredStepIds: [],
        owner: ownerId,
        sourceReference: 'Jira workflow transitions (updated during normal delivery work)',
        rationale: 'Status changes are recorded in Jira independently of the Friday report.',
        confirmed: true,
        confirmedBy: ownerId,
        confirmedAt: '2026-10-09T12:00:00Z',
        isPrivateSource: false,
      },
      {
        id: `rule-promised-${r}`,
        field: 'promised',
        scope: r,
        origin: isUnk ? 'UNKNOWN' : isDep ? 'REQUIRES_STEP' : 'INDEPENDENT',
        requiredStepIds: [fullId],
        owner: ownerId,
        sourceReference: isDep
          ? `${rLabel} account log (copied into Jira only while preparing the ${rLabel} pack)`
          : isUnk
            ? 'Pending confirmation from regional lead'
            : 'Updated directly in Jira when customer dates shift',
        rationale: isDep
          ? `${firstName} copies promised dates from the independently maintained account log into Jira only while preparing the full pack.`
          : isUnk
            ? 'Origin has not been confirmed yet.'
            : 'Promised dates are maintained directly in Jira outside weekly prep.',
        confirmed: !isUnk,
        confirmedBy: isUnk ? undefined : ownerId,
        confirmedAt: isUnk ? undefined : '2026-10-09T12:00:00Z',
        isPrivateSource: isDep,
      },
    );

    // Blocked route (current Jira status alone supplies blockers).
    routes.push({
      id: `route-blocked-current-${r}`,
      label: `${rLabel} current Jira status`,
      outputFactKey: `blocked:${r}`,
      prerequisiteFactKeys: [],
      requiredStepIds: [],
      requiredSourceRuleIds: [`rule-status-${r}`],
      scope: r,
      allowedAudiences: ['exec', 'ops', 'shared'],
      evidenceClass: 'CURRENT_STATE',
      confirmed: true,
      requiresOwnerConfirmation: false,
      disclosureLevel: 'SHARED_SUMMARY',
      requiresReplyForScope: false,
      conveysField: 'status',
      sourceCondition: 'SOURCE_RULE_SUPPORTED',
      periodFilter: 'ALL',
    });

    // Moved routes across delivery methods.
    routes.push(
      {
        id: `route-moved-history-${r}`,
        label: `${rLabel} Jira date history`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-delivery-history'],
        requiredSourceRuleIds: [`rule-promised-${r}`],
        scope: r,
        allowedAudiences: ['exec', 'ops', 'shared'],
        evidenceClass: 'HISTORY_EVENT',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SHARED_SUMMARY',
        requiresReplyForScope: false,
        conveysField: 'promised',
        sourceCondition: 'SOURCE_RULE_SUPPORTED',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-history-check-${r}`,
        label: `${rLabel} focused check with history review`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-delivery-history', checkId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['exec', 'ops', 'shared'],
        evidenceClass: 'TARGETED_REPLY',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-history-full-${r}`,
        label: `${rLabel} full pack with history review`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-delivery-history', fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['exec', 'ops', 'shared'],
        evidenceClass: 'FULL_PACK',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-snapshot-check-${r}`,
        label: `${rLabel} focused check into shared snapshot`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-delivery-snapshot', checkId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['exec', 'ops', 'shared'],
        evidenceClass: 'TARGETED_REPLY',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-snapshot-full-${r}`,
        label: `${rLabel} full pack into shared snapshot`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-delivery-snapshot', fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['exec', 'ops', 'shared'],
        evidenceClass: 'FULL_PACK',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-slide-full-${r}`,
        label: `${rLabel} full pack into leadership slide`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-orig-slide', fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['exec'],
        evidenceClass: 'FULL_PACK',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-moved-digest-full-${r}`,
        label: `${rLabel} full pack into operations digest`,
        outputFactKey: `moved:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: ['step-orig-digest', fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['ops'],
        evidenceClass: 'FULL_PACK',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SCOPE_ONLY',
        requiresReplyForScope: true,
        conveysField: 'promised',
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-full-pack-${r}`,
        label: `${rLabel} detailed pack (direct for Finance)`,
        outputFactKey: `full-pack:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: [fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['finance'],
        evidenceClass: 'FULL_PACK',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SHARED_SUMMARY',
        requiresReplyForScope: false,
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
    );

    // G15 optional deliverable route: Jira date itself written for this region.
    routes.push(
      {
        id: `route-jira-date-deliverable-full-${r}`,
        label: `${rLabel} Jira date updated during full pack`,
        outputFactKey: `jira-date-deliverable:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: [fullId],
        requiredSourceRuleIds: [],
        scope: r,
        allowedAudiences: ['ops', 'scheduling'],
        evidenceClass: 'SYSTEM_DELIVERABLE',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SHARED_SUMMARY',
        requiresReplyForScope: false,
        sourceCondition: 'ANY',
        periodFilter: 'ALL',
      },
      {
        id: `route-jira-date-deliverable-indep-${r}`,
        label: `${rLabel} Jira date updated independently (no prep needed)`,
        outputFactKey: `jira-date-deliverable:${r}`,
        prerequisiteFactKeys: [],
        requiredStepIds: [],
        requiredSourceRuleIds: [`rule-promised-${r}`],
        scope: r,
        allowedAudiences: ['ops', 'scheduling'],
        evidenceClass: 'SYSTEM_DELIVERABLE',
        confirmed: true,
        requiresOwnerConfirmation: false,
        disclosureLevel: 'SHARED_SUMMARY',
        requiresReplyForScope: false,
        sourceCondition: 'INDEPENDENT_ONLY',
        periodFilter: 'ALL',
      },
    );

    // Requirements: both Leadership (exec) and Operations (ops) need blocked & moved lists.
    requirements.push(
      {
        id: `req-blocked-exec-${r}`,
        label: `${rLabel} blocked campaigns (Leadership)`,
        recipientRole: 'RECIPIENT',
        recipientActorId: SAMPLE_ACTORS.accountLead.actorId,
        audience: 'exec',
        use: 'Identify blocked campaigns at Friday cutoff for leadership review.',
        scope: r,
        predicate: 'blocked',
        requiredFactKey: `blocked:${r}`,
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: [],
        hardControl: true,
        permittedAudiences: ['exec', 'ops'],
        confirmed: true,
        confirmedBy: SAMPLE_ACTORS.accountLead.actorId,
        confirmedAt: '2026-10-09T12:00:00Z',
        obligationId: 'blocked',
        active: true,
      },
      {
        id: `req-blocked-ops-${r}`,
        label: `${rLabel} blocked campaigns (Operations)`,
        recipientRole: 'RECIPIENT',
        recipientActorId: SAMPLE_ACTORS.accountLead.actorId,
        audience: 'ops',
        use: 'Identify blocked campaigns at Friday cutoff for operations dispatch.',
        scope: r,
        predicate: 'blocked',
        requiredFactKey: `blocked:${r}`,
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: [],
        hardControl: true,
        permittedAudiences: ['exec', 'ops'],
        confirmed: true,
        confirmedBy: SAMPLE_ACTORS.accountLead.actorId,
        confirmedAt: '2026-10-09T12:00:00Z',
        obligationId: 'blocked',
        active: true,
      },
      {
        id: `req-moved-exec-${r}`,
        label: `${rLabel} promised-date changes (Leadership)`,
        recipientRole: 'RECIPIENT',
        recipientActorId: SAMPLE_ACTORS.accountLead.actorId,
        audience: 'exec',
        use: 'Know which customers had a promised-date change this week.',
        scope: r,
        predicate: 'moved',
        requiredFactKey: `moved:${r}`,
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: [],
        hardControl: true,
        permittedAudiences: ['exec', 'ops'],
        confirmed: true,
        confirmedBy: SAMPLE_ACTORS.accountLead.actorId,
        confirmedAt: '2026-10-09T12:00:00Z',
        obligationId: 'moved',
        active: true,
      },
      {
        id: `req-moved-ops-${r}`,
        label: `${rLabel} promised-date changes (Operations)`,
        recipientRole: 'RECIPIENT',
        recipientActorId: SAMPLE_ACTORS.accountLead.actorId,
        audience: 'ops',
        use: 'Assign customer follow-up when a promised date shifts.',
        scope: r,
        predicate: 'moved',
        requiredFactKey: `moved:${r}`,
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: [],
        hardControl: true,
        permittedAudiences: ['exec', 'ops'],
        confirmed: true,
        confirmedBy: SAMPLE_ACTORS.accountLead.actorId,
        confirmedAt: '2026-10-09T12:00:00Z',
        obligationId: 'moved',
        active: true,
      },
      {
        id: `req-finance-pack-${r}`,
        label: `${rLabel} detailed pack for Finance close`,
        recipientRole: 'FINANCE',
        recipientActorId: SAMPLE_ACTORS.finance.actorId,
        audience: 'finance',
        use: 'Finance requires all detailed regional packs directly at monthly close.',
        scope: r,
        predicate: 'full-pack',
        requiredFactKey: `full-pack:${r}`,
        cadence: opts.financeEveryFriday ? 'WEEKLY' : 'MONTHLY_CLOSE',
        closeOnly: !opts.financeEveryFriday,
        ordinaryOnly: false,
        requiredEvidenceClasses: ['FULL_PACK'],
        hardControl: true,
        permittedAudiences: ['finance'],
        confirmed: true,
        confirmedBy: SAMPLE_ACTORS.finance.actorId,
        confirmedAt: '2026-10-09T12:00:00Z',
        sourceRef: 'sample:confluence:page-finance-close-checklist',
        active: true,
      },
    );

    if (r === 'west') {
      requirements.push({
        id: 'req-jira-date-deliverable-west',
        label: 'West Jira promised date updated for downstream scheduling',
        recipientRole: 'RECIPIENT',
        recipientActorId: SAMPLE_ACTORS.accountLead.actorId,
        audience: 'scheduling',
        use: 'Downstream scheduling reads the Jira promised-date field itself, not only the weekly report.',
        scope: 'west',
        predicate: 'jira-date-deliverable',
        requiredFactKey: 'jira-date-deliverable:west',
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: ['SYSTEM_DELIVERABLE'],
        hardControl: true,
        permittedAudiences: ['scheduling'],
        confirmed: true,
        active: opts.requireWestJiraDateDeliverable ?? false,
      });
    }
  }

  // Subjects & item ID renaming/reordering support.
  const idMap = new Map<string, string>();
  const rawItems = opts.reverseItems ? [...fx.items].reverse() : [...fx.items];
  const subjects: Subject[] = [];
  const baselineValues: BaselineState['values'] = {};

  for (const [origId, origLabel, region, initStatus, initDate] of rawItems) {
    if (!regions.includes(region)) continue;
    const rename = opts.itemRenames?.[origId];
    const id = rename?.id ?? origId;
    const key = rename?.key ?? origId;
    const label = rename?.label ?? origLabel;
    idMap.set(origId, id);
    subjects.push({
      id,
      key,
      label,
      scope: region,
      permittedReference: key,
      metadata: { region },
    });
    baselineValues[id] = {
      status: { value: initStatus, unknown: false, sourceRuleId: `rule-status-${region}`, sourceOrigin: 'INDEPENDENT' },
      promised: { value: initDate, unknown: false, sourceOrigin: 'INDEPENDENT' },
    };
  }

  // Add synthetic placeholder subjects for any extra custom regions beyond default 5.
  for (const r of regions) {
    if (!subjects.some((s) => s.scope === r)) {
      const id = `PROJ-EXTRA-${r.toUpperCase()}`;
      subjects.push({ id, key: id, label: `${r} Account`, scope: r, permittedReference: id, metadata: { region: r } });
      baselineValues[id] = {
        status: { value: 'Green', unknown: false, sourceRuleId: `rule-status-${r}`, sourceOrigin: 'INDEPENDENT' },
        promised: { value: '2026-12-20', unknown: false, sourceOrigin: 'INDEPENDENT' },
      };
    }
  }

  const baseline: BaselineState = {
    asOf: `${fx.openingDate}T${fx.cutoff}:00Z`,
    values: baselineValues,
    source: 'FIXTURE',
    complete: true,
    missingReasons: [],
  };

  // Periods and events.
  const periods: PeriodWindow[] = [];
  const periodSpecs: PeriodSpec[] = [];
  const events: EventRecord[] = [];
  const currentTracker = new Map<string, string | null>();
  for (const [sid, fields] of Object.entries(baselineValues)) {
    for (const [f, bfv] of Object.entries(fields)) {
      currentTracker.set(`${sid}::${f}`, bfv.value);
    }
  }

  let prevDate = fx.openingDate;
  let seq = 1;
  const population = subjects.map((s) => s.id).sort();

  for (const [friday, edits] of fx.weeks) {
    const win: PeriodWindow = {
      key: friday,
      localDate: friday,
      previousCutoff: `${prevDate}T${fx.cutoff}:00Z`,
      cutoff: `${friday}T${fx.cutoff}:00Z`,
      deliveryDeadline: `${friday}T${fx.delivery}:00Z`,
      isClose: isLastFridayOfMonthUtc(friday),
      zone: fx.zone,
    };
    periods.push(win);
    periodSpecs.push({
      ...win,
      frozenPopulation: population,
      populationConfirmed: true,
      sourceCursors: {},
      completeness: 'COMPLETE',
      missingReasons: [],
      missingSubjectIds: [],
    });

    edits.forEach(([editDate, origItemId, field, value], idx) => {
      const sid = idMap.get(origItemId);
      if (!sid) return;
      const prevVal = currentTracker.get(`${sid}::${field}`) ?? null;
      currentTracker.set(`${sid}::${field}`, value);
      const instant = `${editDate}T10:00:00Z`;
      events.push({
        id: `ev-${friday}-${idx + 1}-${sid}-${field}`,
        subjectId: sid,
        source: 'sample-jira',
        sourceRevision: `rev-${friday}-${idx + 1}`,
        entryPosition: 0,
        field,
        oldValue: prevVal,
        newValue: value,
        occurredAt: instant,
        observableAt: instant,
        recordedAt: instant,
        sourceSequence: seq++,
        isIndependentAbsoluteObservation: false,
      });
    });

    prevDate = friday;
  }

  // Initialize fixture-only signed local replies of NONE ([]) for each region & period, then apply overrides.
  const overrideMap = new Map<string, string[]>();
  for (const [friday, region, origIds] of fx.localReplyOverrides) {
    const mapped = origIds.map((oid) => idMap.get(oid) ?? oid).filter((id) => population.includes(id));
    overrideMap.set(`${friday}::${region}`, mapped);
  }

  const responses: TargetedResponse[] = [];
  for (const win of periods) {
    for (const scope of scopes) {
      const ov = overrideMap.get(`${win.key}::${scope.id}`);
      const isOverride = ov !== undefined && ov.length > 0;
      responses.push({
        id: `resp-${win.key}-${scope.id}`,
        periodKey: win.key,
        scope: scope.id,
        expectedRespondent: scope.ownerId!,
        submittedBy: scope.ownerId!,
        kind: isOverride ? 'ITEMS' : 'NONE',
        subjectIds: isOverride ? [...ov] : [],
        coveredFrom: win.previousCutoff,
        coveredThrough: win.cutoff,
        submittedAt: `${win.localDate}T14:00:00Z`,
        sourceEvidenceAt: `${win.localDate}T12:30:00Z`,
        evidencePointer: isOverride ? `${scope.label} account log (permitted reference only)` : `${scope.label} check: no changes`,
        isFixtureDefault: !isOverride,
        confirmation: 'GROUP_CONFIRMED',
        reviewedSubjectIds: [],
      });
    }
  }

  const config: RoutineConfig = {
    schemaVersion: 1,
    id: routineId,
    version: 1,
    title: 'Weekly Regional Campaign Update',
    description:
      'Five regional leads prepare one-hour update packs every Friday. Two coordinators spend 15 minutes each compiling a leadership slide and an operations digest. Finance needs all five detailed packs at monthly close.',
    domain: 'COMMERCIAL',
    coordinatorId: SAMPLE_ACTORS.coordinator.actorId,
    sourceProjectKeys: ['PROJ'],
    sourceProjectIds: ['sample-proj-10000'],
    anchor: {
      kind: 'SAMPLE',
      id: 'sample:anchor:commercial-friday',
      key: 'PROJ',
      title: 'Weekly Regional Campaign Update (Sample)',
    },
    targetProjectKey: 'PROJ',
    targetIssueTypeId: '10001',
    correlationLabelPrefix: 'subtract-ref',
    fieldMap: {
      statusFieldId: 'status',
      blockedStatusIds: ['Blocked'],
      trackedDateFieldId: 'promised',
      trackedDateFieldName: 'Promised date',
      scopeFieldId: 'region',
      customerKeyFieldId: 'permittedReference',
      firstAssignmentCounts: false,
      clearingCounts: true,
      confirmed: true,
      confirmedBy: SAMPLE_ACTORS.coordinator.actorId,
      confirmedAt: '2026-10-09T12:00:00Z',
    },
    zone: fx.zone,
    dayOfWeek: 5,
    cutoff: fx.cutoff,
    delivery: fx.delivery,
    closeRule: 'LAST_OCCURRENCE_OF_MONTH',
    explicitCloseDates: [],
    urgentExceptionPolicy:
      'If a customer-facing milestone slips by more than two days mid-week, notify the Account Lead immediately instead of waiting for Friday.',
    participants,
    scopes,
    steps,
    choiceGroups,
    sourceRules,
    routes,
    requirements,
    obligations: [
      {
        id: 'blocked',
        label: 'Blocked campaigns',
        kind: 'CURRENT_STATE_EQUALS',
        field: 'status',
        targetValue: 'Blocked',
        valueType: 'STRING',
        predicate: 'blocked',
        acceptsTargetedReply: false,
        requiresHistoryRoute: false,
        factKeyPrefix: 'blocked',
        treatUnknownAsFlagged: false,
        firstAssignmentCounts: false,
        clearingCounts: true,
        closeOnly: false,
        includeInListComparison: true,
      },
      {
        id: 'moved',
        label: 'Promised-date changes',
        kind: 'CHANGED_IN_WINDOW',
        field: 'promised',
        valueType: 'DATE',
        predicate: 'moved',
        acceptsTargetedReply: true,
        requiresHistoryRoute: true,
        factKeyPrefix: 'moved',
        treatUnknownAsFlagged: false,
        firstAssignmentCounts: false,
        clearingCounts: true,
        closeOnly: false,
        includeInListComparison: true,
      },
    ],
    subjects,
    recoveryPolicy: {
      bufferMinutes: 15,
      verificationMinutes: 0,
      leadCheckOffsetMinutes: 15,
      backupOwnerId: SAMPLE_ACTORS.backup.actorId,
      manualFallbackInstruction:
        'If West has not replied by 14:45 UTC, Taylor pings Maya directly in Slack/email to prepare the full West pack starting no later than 15:00 UTC for the 16:00 UTC history review (17:00 UTC delivery).',
      workingWindowStart: '08:00',
      workingWindowEnd: '18:00',
    },
    discoveryLinks: opts.includeSampleDiscovery
      ? [
          {
            id: 'disc-finance-checklist',
            sourceSystem: 'TEAMWORK_GRAPH',
            queryName: 'confluencePageLinkedConfluencePages',
            fromAri: 'ari:cloud:confluence:sample-site:page/brief-100',
            toAri: 'ari:cloud:confluence:sample-site:page/finance-checklist-200',
            toType: 'CONFLUENCE_PAGE',
            toTitle: 'Monthly Finance Close Checklist',
            relationship: 'links_to',
            ownerActorId: SAMPLE_ACTORS.finance.actorId,
            ownerDisplayName: SAMPLE_ACTORS.finance.displayName,
            status: 'CONFIRMED_CLOSE_ONLY',
            suggestedCadence: 'MONTHLY_CLOSE',
            confirmedBy: SAMPLE_ACTORS.finance.actorId,
            confirmedAt: '2026-10-09T12:10:00Z',
            disclosureLevel: 'SHARED_SUMMARY',
            pageVersion: 4,
          },
          {
            id: 'disc-jira-hierarchy-1',
            sourceSystem: 'TEAMWORK_GRAPH',
            queryName: 'jiraWorkItemHierarchy',
            fromAri: 'ari:cloud:jira:sample-site:issue/PROJ-100',
            toAri: 'ari:cloud:jira:sample-site:issue/PROJ-104',
            toType: 'JIRA_ISSUE',
            toTitle: 'PROJ-104 • Harbor Campaign',
            relationship: 'child_of',
            ownerActorId: SAMPLE_ACTORS.west.actorId,
            ownerDisplayName: SAMPLE_ACTORS.west.displayName,
            status: 'CONFIRMED_BINDING',
            disclosureLevel: 'SHARED_SUMMARY',
          },
        ]
      : [],
    confluenceBindings: opts.includeSampleDiscovery
      ? [
          {
            id: 'conf-bind-finance-month-end',
            pageId: 'brief-100',
            pageVersion: 7,
            pageTitle: 'Commercial Operations Operating Brief',
            spaceKey: 'OPS',
            selectedText: 'at month end',
            contextBefore: 'Finance receives all five detailed regional packs ',
            contextAfter: ' for the close review.',
            occurrenceIndex: 0,
            textFingerprint: 'sample-fp-finance-month-end-v7',
            requirementId: 'req-finance-pack-west',
            requirementIds: regions.map((r) => `req-finance-pack-${r}`),
            ownerActorId: SAMPLE_ACTORS.finance.actorId,
            status: 'CONFIRMED',
            schedule: { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] },
            confirmedBy: SAMPLE_ACTORS.finance.actorId,
            confirmedAt: '2026-10-09T12:10:00Z',
            agreementVersion: 1,
            history: [
              { at: '2026-10-09T12:05:00Z', actorId: SAMPLE_ACTORS.coordinator.actorId, action: 'BOUND', pageVersion: 7, note: 'Passage linked to the five Finance pack requirements.' },
              { at: '2026-10-09T12:10:00Z', actorId: SAMPLE_ACTORS.finance.actorId, action: 'CONFIRMED', pageVersion: 7, note: 'Finance confirmed full packs are needed at month end only.' },
            ],
            boundBy: SAMPLE_ACTORS.coordinator.actorId,
            boundAt: '2026-10-09T12:05:00Z',
            needsReconfirmation: false,
            disclosureLevel: 'SHARED_SUMMARY',
          },
        ]
      : [],
    retentionDays: 90,
    allowWorkflowTransitions: false,
    scenarioKey: 'commercial',
    concerns: [],
  };

  return { config, baseline, events, responses, periods, periodSpecs };
}

/**
 * Independent shortcut cost oracle for the §7 fixture ONLY (used exclusively in tests
 * to cross-check all 64 independence mask × close combinations without calling the
 * optimizer or its coverage helper!). Invalid for arbitrary shared costs.
 */
export function independentFixtureOracleCost(params: {
  regions: ReadonlyArray<string>;
  dependentMask: ReadonlySet<string>;
  unknownMask?: ReadonlySet<string>;
  isClose: boolean;
  fullMinutes?: number;
  checkMinutes?: number;
  deliveryMinutes?: RawCommercialFixture['deliveryMinutes'];
  unavailableChecks?: ReadonlySet<string>;
}): { minMinutes: number; method: string; choices: Record<string, 'skip' | 'check' | 'full'> } {
  const full = params.fullMinutes ?? COMMERCIAL_FIXTURE_INPUT.fullMinutes;
  const check = params.checkMinutes ?? COMMERCIAL_FIXTURE_INPUT.checkMinutes;
  const del = params.deliveryMinutes ?? COMMERCIAL_FIXTURE_INPUT.deliveryMinutes;
  const unavail = params.unavailableChecks ?? new Set<string>();
  const unk = params.unknownMask ?? new Set<string>();

  // Only methods serving both exec and ops are admissible for complete coverage: both, snapshot, history.
  const methods: Array<keyof RawCommercialFixture['deliveryMinutes']> = ['both', 'snapshot', 'history'];
  let best = { minMinutes: Infinity, method: '', choices: {} as Record<string, 'skip' | 'check' | 'full'> };

  for (const m of methods) {
    let total = del[m];
    const choices: Record<string, 'skip' | 'check' | 'full'> = {};
    for (const r of params.regions) {
      if (m === 'both' || params.isClose) {
        total += full;
        choices[r] = 'full';
      } else if (m === 'history' && !params.dependentMask.has(r) && !unk.has(r)) {
        choices[r] = 'skip';
      } else if (!unavail.has(r) && check <= full) {
        total += check;
        choices[r] = 'check';
      } else {
        total += full;
        choices[r] = 'full';
      }
    }
    if (total < best.minMinutes) {
      best = { minMinutes: total, method: m, choices };
    }
  }
  return best;
}
