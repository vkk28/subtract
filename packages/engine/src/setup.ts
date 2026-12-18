import {
  RoutineSetupSchema,
  type ChoiceGroup,
  type EvidenceRoute,
  type ObligationSpec,
  type Participant,
  type Requirement,
  type RoutineConfig,
  type RoutineSetup,
  type SourceRule,
  type WorkStep,
} from '@subtract/contracts';

/**
 * Builds a RoutineConfig from the four setup answers (§6). Pure and deterministic: the same answers
 * with different labels, order or IDs produce equivalent plans. Baseline work is strictly the current
 * packs and outputs; candidate checks, the history review and the snapshot are never part of it.
 */
export function buildRoutineFromSetup(raw: RoutineSetup): RoutineConfig {
  const s = RoutineSetupSchema.parse(raw);
  const groupIds = new Set(s.groups.map((g) => g.id));
  if (groupIds.size !== s.groups.length) throw new Error('Group IDs must be unique.');
  const statusField = s.fieldMap.statusFieldId;
  const dateField = s.fieldMap.trackedDateFieldId;
  const audiences = [...new Set(s.outputs.map((o) => o.audience))];

  // Participants: everyone named, with group scopes for producers and broad scopes for other roles.
  const allScopes = s.groups.map((g) => g.id);
  const byActor = new Map<string, Participant>();
  const ensure = (actorId: string, displayName: string, roles: Participant['roles'], scopes: string[]) => {
    const cur = byActor.get(actorId);
    if (cur) {
      cur.roles = [...new Set([...cur.roles, ...roles])];
      cur.scopes = [...new Set([...cur.scopes, ...scopes])];
      return;
    }
    byActor.set(actorId, { actorId, displayName, roles: [...roles], scopes: [...scopes], disclosureLevel: 'SHARED_SUMMARY', available: true, isBackupFor: [] });
  };
  for (const p of s.people) {
    const broad = p.roles.some((r) => r !== 'PRODUCER' && r !== 'VIEWER');
    ensure(p.actorId, p.displayName, p.roles, broad ? allScopes : []);
    const cur = byActor.get(p.actorId)!;
    cur.available = p.available;
    cur.isBackupFor = [...new Set([...cur.isBackupFor, ...p.backupFor])];
    if (p.roles.includes('VIEWER') && p.roles.length === 1) cur.disclosureLevel = 'PUBLIC_PROJECT';
  }
  const nameOf = (id: string) => s.people.find((p) => p.actorId === id)?.displayName ?? id;
  ensure(s.coordinatorId, nameOf(s.coordinatorId), ['COORDINATOR'], allScopes);
  for (const g of s.groups) {
    ensure(g.ownerId, nameOf(g.ownerId), ['PRODUCER'], [g.id]);
    const owner = byActor.get(g.ownerId)!;
    if (!owner.roles.some((r) => r !== 'PRODUCER')) owner.disclosureLevel = 'SCOPE_ONLY';
    if (g.backupOwnerId) {
      ensure(g.backupOwnerId, nameOf(g.backupOwnerId), ['BACKUP'], [g.id]);
      const b = byActor.get(g.backupOwnerId)!;
      b.isBackupFor = [...new Set([...b.isBackupFor, g.ownerId])];
    }
  }
  for (const o of s.outputs) {
    ensure(o.ownerId, nameOf(o.ownerId), ['COORDINATOR'], allScopes);
    ensure(o.recipientActorId, nameOf(o.recipientActorId), ['RECIPIENT'], allScopes);
  }
  if (s.close) ensure(s.close.recipientActorId, nameOf(s.close.recipientActorId), ['FINANCE', 'RECIPIENT'], allScopes);
  for (const e of s.evaluatorIds) ensure(e, nameOf(e), ['EVALUATOR'], allScopes);
  if (s.backupId) ensure(s.backupId, nameOf(s.backupId), ['BACKUP'], allScopes);
  if (s.alternatives.history) ensure(s.alternatives.history.ownerId, nameOf(s.alternatives.history.ownerId), ['COORDINATOR'], allScopes);
  if (s.alternatives.snapshot) ensure(s.alternatives.snapshot.ownerId, nameOf(s.alternatives.snapshot.ownerId), ['COORDINATOR'], allScopes);

  const steps: WorkStep[] = [];
  const outputStepId = (o: { id: string }) => `step-output-${o.id}`;
  for (const o of s.outputs) {
    steps.push({
      id: outputStepId(o),
      label: o.label,
      description: `Current output for ${o.audience}, compiled from every group's pack.`,
      owner: o.ownerId,
      role: 'COORDINATOR',
      minutes: o.minutes,
      elapsedMinutes: o.minutes,
      prerequisiteIds: [],
      available: true,
      isCurrent: true,
      kind: 'ORIGINAL_OUTPUT',
      audience: [o.audience],
      factOutputs: [`output:${o.id}`],
      setupMinutes: 0,
    });
  }
  const historyId = 'step-alt-history';
  const snapshotId = 'step-alt-snapshot';
  if (s.alternatives.history) {
    steps.push({
      id: historyId,
      label: 'Shared Jira history review',
      description: 'Review Jira status and supported date edits for every group, plus any retained check answers.',
      owner: s.alternatives.history.ownerId,
      role: 'COORDINATOR',
      minutes: s.alternatives.history.minutes,
      elapsedMinutes: s.alternatives.history.minutes,
      prerequisiteIds: [],
      available: s.alternatives.history.available,
      isCurrent: false,
      kind: 'DELIVERY',
      audience: audiences,
      factOutputs: ['output:history'],
      instructionTemplate: 'Review the Jira changelog for supported date edits and current status, plus any retained check answers.',
      setupMinutes: 0,
    });
  }
  if (s.alternatives.snapshot) {
    steps.push({
      id: snapshotId,
      label: 'Shared reviewed snapshot',
      description: 'One shared list built from checks or full packs supplied by every group.',
      owner: s.alternatives.snapshot.ownerId,
      role: 'COORDINATOR',
      minutes: s.alternatives.snapshot.minutes,
      elapsedMinutes: s.alternatives.snapshot.minutes,
      prerequisiteIds: [],
      available: s.alternatives.snapshot.available,
      isCurrent: false,
      kind: 'DELIVERY',
      audience: audiences,
      factOutputs: ['output:snapshot'],
      instructionTemplate: 'Compile one reviewed list from the groups’ checks or packs.',
      setupMinutes: 0,
    });
  }

  const deliveryOptions: ChoiceGroup['options'] = [
    {
      id: 'current',
      label: s.outputs.length > 1 ? `Current outputs (${s.outputs.map((o) => o.label).join(' + ')})` : s.outputs[0]!.label,
      mode: 'delivery',
      stepIds: s.outputs.map(outputStepId),
      isOriginalOutput: true,
      requiresGroupModes: { '*': 'full' },
      isBaseline: true,
      deliveryMethod: s.outputs.length > 1 ? 'both' : 'custom',
    },
  ];
  if (s.outputs.length > 1) {
    for (const o of s.outputs) {
      deliveryOptions.push({
        id: `only-${o.id}`,
        label: `${o.label} only`,
        mode: 'delivery',
        stepIds: [outputStepId(o)],
        isOriginalOutput: true,
        requiresGroupModes: { '*': 'full' },
        isBaseline: false,
        deliveryMethod: 'custom',
      });
    }
  }
  if (s.alternatives.snapshot) {
    deliveryOptions.push({ id: 'snapshot', label: 'Shared reviewed snapshot', mode: 'delivery', stepIds: [snapshotId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false, deliveryMethod: 'snapshot' });
  }
  if (s.alternatives.history) {
    deliveryOptions.push({ id: 'history', label: 'Shared Jira history review', mode: 'delivery', stepIds: [historyId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false, deliveryMethod: 'history' });
  }
  const choiceGroups: ChoiceGroup[] = [{ id: 'delivery', label: 'How the report reaches people', kind: 'DELIVERY', options: deliveryOptions }];

  const sourceRules: SourceRule[] = [];
  const routes: EvidenceRoute[] = [];
  const requirements: Requirement[] = [];
  const closeGroups = s.close ? (s.close.groups === '*' ? allScopes : s.close.groups) : [];

  for (const g of s.groups) {
    const packId = `step-pack-${g.id}`;
    const checkId = `step-check-${g.id}`;
    const hasCheck = g.checkMinutes !== null;
    steps.push({
      id: packId,
      label: g.packLabel ?? `${g.label} pack`,
      description: `Current ${g.label} preparation by ${nameOf(g.ownerId)}.`,
      owner: g.ownerId,
      role: 'PRODUCER',
      scope: g.id,
      minutes: g.packMinutes,
      elapsedMinutes: g.packElapsedMinutes ?? g.packMinutes,
      prerequisiteIds: [],
      available: g.packAvailable,
      isCurrent: true,
      kind: 'PREP',
      audience: [...audiences, ...(s.close ? ['close'] : [])],
      factOutputs: [`full-pack:${g.id}`, `date:${g.id}`],
      instructionTemplate: `${nameOf(g.ownerId)}, prepare the full ${g.label} pack before cutoff.`,
      setupMinutes: 0,
    });
    if (hasCheck) {
      steps.push({
        id: checkId,
        label: `${g.label} targeted check`,
        description: `Short question to ${nameOf(g.ownerId)} confirming which ${g.label} cases changed.`,
        owner: g.ownerId,
        role: 'PRODUCER',
        scope: g.id,
        minutes: g.checkMinutes!,
        elapsedMinutes: g.checkMinutes!,
        prerequisiteIds: [],
        available: g.checkAvailable,
        isCurrent: false,
        kind: 'CHECK',
        audience: audiences,
        factOutputs: [`date:${g.id}`],
        instructionTemplate:
          g.checkQuestion ??
          `${nameOf(g.ownerId)}, which ${g.label} cases had a ${s.dateLabel.toLowerCase()} this period, including changes later reversed? List them or confirm there were none.`,
        setupMinutes: 0,
      });
    }
    choiceGroups.push({
      id: `group:${g.id}`,
      label: `${g.label} input`,
      kind: 'SCOPE_INPUT',
      scope: g.id,
      options: [
        { id: 'skip', label: 'Skip', mode: 'skip', stepIds: [], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false },
        ...(hasCheck ? [{ id: 'check', label: 'Targeted check', mode: 'check' as const, stepIds: [checkId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: false }] : []),
        { id: 'full', label: 'Full pack', mode: 'full', stepIds: [packId], isOriginalOutput: false, requiresGroupModes: {}, isBaseline: true },
      ],
    });

    const confirmed = Boolean(g.originConfirmedBy) && g.originConfirmedBy === g.ownerId;
    sourceRules.push(
      {
        id: `rule-status-${g.id}`,
        field: statusField,
        scope: g.id,
        origin: g.statusOrigin,
        requiredStepIds: [packId],
        owner: g.ownerId,
        sourceReference: 'Jira workflow status',
        rationale: '',
        confirmed: g.statusOrigin !== 'UNKNOWN' && (confirmed || g.statusOrigin === 'INDEPENDENT'),
        isPrivateSource: false,
      },
      {
        id: `rule-date-${g.id}`,
        field: dateField,
        scope: g.id,
        origin: g.dateOrigin,
        requiredStepIds: [packId],
        owner: g.ownerId,
        sourceReference: g.dateSourceReference,
        rationale: g.dateOrigin === 'REQUIRES_STEP' ? `${nameOf(g.ownerId)} records this date in Jira only while preparing the ${g.label} pack.` : '',
        confirmed: g.dateOrigin !== 'UNKNOWN' && confirmed,
        confirmedBy: confirmed ? g.ownerId : undefined,
        isPrivateSource: g.privateDateSource,
      },
    );

    const base = {
      prerequisiteFactKeys: [],
      scope: g.id,
      confirmed: true,
      requiresOwnerConfirmation: false,
      periodFilter: 'ALL' as const,
    };
    routes.push({
      ...base,
      id: `route-status-current-${g.id}`,
      label: `${g.label} current Jira status`,
      outputFactKey: `status:${g.id}`,
      requiredStepIds: [],
      requiredSourceRuleIds: [`rule-status-${g.id}`],
      allowedAudiences: ['*'],
      evidenceClass: 'CURRENT_STATE',
      disclosureLevel: 'SHARED_SUMMARY',
      requiresReplyForScope: false,
      conveysField: statusField,
      sourceCondition: 'SOURCE_RULE_SUPPORTED',
    });
    if (s.alternatives.history) {
      routes.push({
        ...base,
        id: `route-date-history-${g.id}`,
        label: `${g.label} Jira date history`,
        outputFactKey: `date:${g.id}`,
        requiredStepIds: [historyId],
        requiredSourceRuleIds: [`rule-date-${g.id}`],
        allowedAudiences: ['*'],
        evidenceClass: 'HISTORY_EVENT',
        disclosureLevel: 'SHARED_SUMMARY',
        requiresReplyForScope: false,
        conveysField: dateField,
        sourceCondition: 'SOURCE_RULE_SUPPORTED',
      });
      if (hasCheck) {
        routes.push({ ...base, id: `route-date-history-check-${g.id}`, label: `${g.label} check with history review`, outputFactKey: `date:${g.id}`, requiredStepIds: [historyId, checkId], requiredSourceRuleIds: [], allowedAudiences: ['*'], evidenceClass: 'TARGETED_REPLY', disclosureLevel: 'SCOPE_ONLY', requiresReplyForScope: true, conveysField: dateField, sourceCondition: 'ANY' });
      }
      routes.push({ ...base, id: `route-date-history-pack-${g.id}`, label: `${g.label} pack with history review`, outputFactKey: `date:${g.id}`, requiredStepIds: [historyId, packId], requiredSourceRuleIds: [], allowedAudiences: ['*'], evidenceClass: 'FULL_PACK', disclosureLevel: 'SCOPE_ONLY', requiresReplyForScope: true, conveysField: dateField, sourceCondition: 'ANY' });
    }
    if (s.alternatives.snapshot) {
      if (hasCheck) {
        routes.push({ ...base, id: `route-date-snapshot-check-${g.id}`, label: `${g.label} check into shared snapshot`, outputFactKey: `date:${g.id}`, requiredStepIds: [snapshotId, checkId], requiredSourceRuleIds: [], allowedAudiences: ['*'], evidenceClass: 'TARGETED_REPLY', disclosureLevel: 'SCOPE_ONLY', requiresReplyForScope: true, conveysField: dateField, sourceCondition: 'ANY' });
      }
      routes.push({ ...base, id: `route-date-snapshot-pack-${g.id}`, label: `${g.label} pack into shared snapshot`, outputFactKey: `date:${g.id}`, requiredStepIds: [snapshotId, packId], requiredSourceRuleIds: [], allowedAudiences: ['*'], evidenceClass: 'FULL_PACK', disclosureLevel: 'SCOPE_ONLY', requiresReplyForScope: true, conveysField: dateField, sourceCondition: 'ANY' });
    }
    for (const o of s.outputs) {
      routes.push({ ...base, id: `route-date-${o.id}-pack-${g.id}`, label: `${g.label} pack into ${o.label}`, outputFactKey: `date:${g.id}`, requiredStepIds: [outputStepId(o), packId], requiredSourceRuleIds: [], allowedAudiences: [o.audience], evidenceClass: 'FULL_PACK', disclosureLevel: 'SCOPE_ONLY', requiresReplyForScope: true, conveysField: dateField, sourceCondition: 'ANY' });
    }
    routes.push({ ...base, id: `route-full-pack-${g.id}`, label: `${g.label} full pack (direct)`, outputFactKey: `full-pack:${g.id}`, requiredStepIds: [packId], requiredSourceRuleIds: [], allowedAudiences: ['close'], evidenceClass: 'FULL_PACK', disclosureLevel: 'SHARED_SUMMARY', requiresReplyForScope: false, sourceCondition: 'ANY' });
    routes.push(
      { ...base, id: `route-jira-date-pack-${g.id}`, label: `${g.label} Jira date updated during pack`, outputFactKey: `jira-date:${g.id}`, requiredStepIds: [packId], requiredSourceRuleIds: [], allowedAudiences: ['*'], evidenceClass: 'SYSTEM_DELIVERABLE', disclosureLevel: 'SHARED_SUMMARY', requiresReplyForScope: false, sourceCondition: 'ANY' },
      { ...base, id: `route-jira-date-indep-${g.id}`, label: `${g.label} Jira date updated independently`, outputFactKey: `jira-date:${g.id}`, requiredStepIds: [], requiredSourceRuleIds: [`rule-date-${g.id}`], allowedAudiences: ['*'], evidenceClass: 'SYSTEM_DELIVERABLE', disclosureLevel: 'SHARED_SUMMARY', requiresReplyForScope: false, sourceCondition: 'INDEPENDENT_ONLY' },
    );

    for (const o of s.outputs) {
      const recip = o.recipientActorId;
      if (o.decisions.includes('status')) {
        requirements.push({
          id: `req-status-${o.id}-${g.id}`,
          label: `${g.label}: ${s.statusLabel.toLowerCase()} for ${o.label}`,
          recipientRole: 'RECIPIENT',
          recipientActorId: recip,
          ownerActorId: recip,
          audience: o.audience,
          use: `${nameOf(recip)} decides on ${s.statusLabel.toLowerCase()} from ${o.label}.`,
          scope: g.id,
          predicate: 'status',
          requiredFactKey: `status:${g.id}`,
          cadence: 'WEEKLY',
          closeOnly: false,
          ordinaryOnly: false,
          requiredEvidenceClasses: [],
          hardControl: true,
          permittedAudiences: [o.audience],
          confirmed: true,
          confirmedBy: recip,
          obligationId: 'status',
          active: true,
        });
      }
      if (o.decisions.includes('date')) {
        requirements.push({
          id: `req-date-${o.id}-${g.id}`,
          label: `${g.label}: ${s.dateLabel.toLowerCase()} for ${o.label}`,
          recipientRole: 'RECIPIENT',
          recipientActorId: recip,
          ownerActorId: recip,
          audience: o.audience,
          use: `${nameOf(recip)} follows up every ${s.dateLabel.toLowerCase().replace(/s$/, '')} in ${g.label}.`,
          scope: g.id,
          predicate: 'date',
          requiredFactKey: `date:${g.id}`,
          cadence: 'WEEKLY',
          closeOnly: false,
          ordinaryOnly: false,
          requiredEvidenceClasses: [],
          hardControl: true,
          permittedAudiences: [o.audience],
          confirmed: true,
          confirmedBy: recip,
          obligationId: 'date',
          active: true,
        });
      }
    }
    if (s.close && closeGroups.includes(g.id)) {
      requirements.push({
        id: `req-close-pack-${g.id}`,
        label: `${g.label}: ${s.close.label}`,
        recipientRole: 'FINANCE',
        recipientActorId: s.close.recipientActorId,
        ownerActorId: s.close.recipientActorId,
        audience: 'close',
        use: `${nameOf(s.close.recipientActorId)} needs the full ${g.label} pack at close.`,
        scope: g.id,
        predicate: 'full-pack',
        requiredFactKey: `full-pack:${g.id}`,
        cadence: 'MONTHLY_CLOSE',
        closeOnly: true,
        ordinaryOnly: false,
        requiredEvidenceClasses: ['FULL_PACK'],
        hardControl: true,
        permittedAudiences: ['close'],
        confirmed: true,
        confirmedBy: s.close.recipientActorId,
        sourceRef: s.close.sourceRef,
        schedule: { kind: 'CLOSE_ONLY', dates: [], exceptDates: [] },
        active: true,
      });
    }
    if (s.jiraDateDeliverableGroups.includes(g.id)) {
      requirements.push({
        id: `req-jira-date-${g.id}`,
        label: `${g.label}: Jira date kept current for scheduling`,
        recipientRole: 'RECIPIENT',
        recipientActorId: s.outputs[0]!.recipientActorId,
        audience: 'scheduling',
        use: 'A downstream system reads the Jira date itself, not only the report.',
        scope: g.id,
        predicate: 'jira-date',
        requiredFactKey: `jira-date:${g.id}`,
        cadence: 'WEEKLY',
        closeOnly: false,
        ordinaryOnly: false,
        requiredEvidenceClasses: ['SYSTEM_DELIVERABLE'],
        hardControl: true,
        permittedAudiences: ['scheduling'],
        confirmed: true,
        active: true,
      });
    }
  }

  const obligations: ObligationSpec[] = [
    {
      id: 'status',
      label: s.statusLabel,
      kind: 'CURRENT_STATE_EQUALS',
      field: statusField,
      targetValue: s.fieldMap.blockedStatusIds[0] ?? 'Blocked',
      valueType: 'STRING',
      predicate: 'status',
      acceptsTargetedReply: false,
      requiresHistoryRoute: false,
      factKeyPrefix: 'status',
      treatUnknownAsFlagged: false,
      firstAssignmentCounts: false,
      clearingCounts: true,
      closeOnly: false,
      includeInListComparison: true,
    },
    {
      id: 'date',
      label: s.dateLabel,
      kind: 'CHANGED_IN_WINDOW',
      field: dateField,
      valueType: 'DATE',
      predicate: 'date',
      acceptsTargetedReply: true,
      requiresHistoryRoute: true,
      factKeyPrefix: 'date',
      treatUnknownAsFlagged: false,
      firstAssignmentCounts: s.fieldMap.firstAssignmentCounts,
      clearingCounts: s.fieldMap.clearingCounts,
      closeOnly: false,
      includeInListComparison: true,
    },
  ];

  return {
    schemaVersion: 1,
    id: s.id,
    version: 1,
    title: s.title,
    description: s.description,
    domain: 'CUSTOM',
    coordinatorId: s.coordinatorId,
    sourceProjectKeys: s.sourceProjectKeys,
    sourceProjectIds: [],
    anchor: s.anchor,
    targetProjectKey: s.targetProjectKey ?? s.sourceProjectKeys[0],
    targetIssueTypeId: s.targetIssueTypeId,
    correlationLabelPrefix: 'subtract-ref',
    fieldMap: s.fieldMap,
    zone: s.zone,
    dayOfWeek: s.dayOfWeek,
    cutoff: s.cutoff,
    delivery: s.delivery,
    closeRule: s.closeRule,
    explicitCloseDates: s.explicitCloseDates,
    urgentExceptionPolicy: 'Escalate immediately to the coordinator and the affected recipient; do not wait for the next occurrence.',
    participants: [...byActor.values()],
    scopes: s.groups.map((g) => ({ id: g.id, label: g.label, ownerId: g.ownerId })),
    steps,
    choiceGroups,
    sourceRules,
    routes,
    requirements,
    obligations,
    subjects: [],
    recoveryPolicy: {
      bufferMinutes: 15,
      verificationMinutes: 0,
      leadCheckOffsetMinutes: 15,
      backupOwnerId: s.backupId ?? s.coordinatorId,
      manualFallbackInstruction: '',
      workingWindowStart: '08:00',
      workingWindowEnd: '18:00',
    },
    discoveryLinks: [],
    confluenceBindings: [],
    retentionDays: s.retentionDays,
    allowWorkflowTransitions: false,

    concerns: [],
  };
}
