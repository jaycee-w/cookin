'use client';

import type { RefObject } from 'react';
import type { Assessment, DecisionInput, Evidence } from '@/shared/decision-schema';
import { resultLabels } from '@/frontend/common/result-copy';
import { evidenceOrigin } from './evidence-origin';

/**
 * The demo's prepared suggestion after "Review impact" (the demo has no model
 * chat). Loading it edits the draft; the person then previews and saves as
 * usual, so the saved run records "Revised after". Team workspaces develop
 * estimates in chat Thinking instead.
 */
export function ReviewSuggestions({ panel, assessment, input, evidence, onLoad, onDismiss }: {
  panel: RefObject<HTMLElement | null>; assessment: Assessment; input: DecisionInput; evidence: Evidence[];
  onLoad: () => void; onDismiss: () => void;
}) {
  return <section ref={panel} tabIndex={-1} className="panel stack suggestions" aria-label="Suggested assumptions">
    <div><p className="eyebrow">Suggested assumptions</p><h2>Review before you simulate</h2></div>
    <p className="caption">A prepared example for this fictional update. Check the citation, load the suggestion into the draft, then preview and save.</p>
    {assessment.options.map(suggestion => <div className="evidence-box" key={suggestion.optionId}>
      <h3>{input.options.find(option => option.id === suggestion.optionId)?.name}</h3>
      <p>{suggestion.rationale}</p>
      <p className="caption">{suggestion.assumption ? [suggestion.assumption.low, suggestion.assumption.likely, suggestion.assumption.high].join(' / ') + ' ' + input.unit + ' · ' +
        resultLabels.noChange.toLowerCase() + ' ' + suggestion.assumption.risk + '%' : 'More supporting data is needed.'}</p>
      {suggestion.citations.map(citation => {
        const item = evidence.find(entry => entry.id === citation);
        return item && <details key={item.id}><summary>{item.title}</summary>{evidenceOrigin(item)}
          {item.excerpts.slice(0, 3).map((chunk, index) => <p key={index}>{chunk.locator} · {chunk.text}</p>)}</details>;
      })}
    </div>)}
    {assessment.gaps.length > 0 && <p className="warning">{assessment.gaps.join(' ')}</p>}
    <div className="actions">
      <button type="button" className="button outline" onClick={onLoad}>Load suggestions into draft</button>
      <button type="button" className="plain" onClick={onDismiss}>Keep current assumptions</button>
    </div>
  </section>;
}
