'use client';

import { useRef, useState, type SetStateAction } from 'react';
import { decisionInput, type DecisionInput, type Evidence } from '@/shared/decision-schema';
import { basisIssues, forecastFieldLabel, manualBasis } from '@/shared/forecast-provenance';
import { simulationGaps } from '@/shared/simulation-flow';
import { plainCopy } from '@/frontend/common/result-copy';
import type { StagedWatch, Update } from '@/frontend/sources/source-types';

/**
 * The working draft and the evidence around it. Every edit bumps
 * `draftRevision`, so a chat reply computed for an older draft is refused.
 * Manual edits keep the provenance basis honest via `manualBasis`.
 */
export function useDecisionDraft({ draft, chatEnabled, evidence, updates }: {
  draft: DecisionInput; chatEnabled: boolean; evidence: Evidence[]; updates: Update[];
}) {
  const [input, setInput] = useState(() => chatEnabled ? manualBasis(undefined, draft) : draft);
  const draftRevision = useRef(0);
  const [stagedWatches, setStagedWatches] = useState<StagedWatch[]>([]);
  const [imported, setImported] = useState<Evidence[]>([]);
  const [analysisPermissions, setAnalysisPermissions] = useState<Record<string, boolean>>({});

  // Saved evidence plus items imported in this tab, with permission changes made here applied.
  const workspaceEvidence = [...imported.filter(item => !evidence.some(saved => saved.id === item.id)), ...evidence]
    .map(item => analysisPermissions[item.id] === undefined ? item : { ...item, modelAllowed: analysisPermissions[item.id] });
  // Attachable: not headline-only, and not a new (unreviewed) update.
  const evidenceList = workspaceEvidence.filter(item => item.coverage !== 'metadata' &&
    !updates.some(update => update.id === item.id && update.status === 'new'));
  const attached = workspaceEvidence.filter(item => input.evidenceIds.includes(item.id));

  const editDraft = (next: SetStateAction<DecisionInput>) => {
    draftRevision.current++;
    setInput(previous => {
      const candidate = typeof next === 'function' ? next(previous) : next;
      return (chatEnabled || previous.provenance) && candidate.provenance === previous.provenance ? manualBasis(previous, candidate) : candidate;
    });
  };
  const patchDraft = (patch: Partial<DecisionInput>) => editDraft(previous => ({ ...previous, ...patch }));
  const update = <K extends keyof DecisionInput>(key: K, value: DecisionInput[K]) => patchDraft({ [key]: value });
  const updateOption = (id: string, change: Partial<DecisionInput['options'][number]>) =>
    update('options', input.options.map(option => option.id === id ? { ...option, ...change } : option));
  const toggleEvidence = (id: string, checked: boolean) => {
    editDraft(previous => ({ ...previous, evidenceIds: checked
      ? [...new Set([...previous.evidenceIds, id])]
      : previous.evidenceIds.filter(value => value !== id) }));
  };
  function updateStagedWatches(items: StagedWatch[]) {
    draftRevision.current++;
    setStagedWatches(items);
  }
  function setPermission(id: string, allowed: boolean) {
    draftRevision.current++;
    setAnalysisPermissions(previous => ({ ...previous, [id]: allowed }));
  }
  /** Adds evidence that arrived in this tab (an import or a chat research result) ahead of older copies. */
  function addImported(items: Evidence[]) {
    setImported(previous => [...items, ...previous.filter(item => !items.some(added => added.id === item.id))]);
  }

  /** The draft as a valid decision, or an error a person can act on (field names, not schema paths). */
  function validated(candidate = input) {
    const parsed = decisionInput.safeParse(candidate);
    if (!parsed.success) {
      const gap = simulationGaps(candidate).find(item => item.kind !== 'source');
      throw new Error(plainCopy(gap?.message ?? parsed.error.issues[0].message));
    }
    const gaps = basisIssues(parsed.data);
    if (gaps.length) throw new Error(plainCopy('Review the sources or assumptions for: ' + gaps.map(field => forecastFieldLabel(parsed.data, field)).join('; ')));
    return parsed.data;
  }

  return {
    input, draftRevision, editDraft, patchDraft, update, updateOption, toggleEvidence, validated,
    stagedWatches, setStagedWatches, updateStagedWatches,
    workspaceEvidence, evidenceList, attached, addImported, setPermission, setAnalysisPermissions,
  };
}

export type DecisionDraft = ReturnType<typeof useDecisionDraft>;
