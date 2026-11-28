'use client';

import type { Run } from '@/backend/decisions/decision-records';
import { resultLabels } from '@/frontend/common/result-copy';
import { evidenceOrigin } from './evidence-origin';

/**
 * Suggested assumptions from the legacy background estimate. Only the demo's
 * "Review impact" produces these now (a prepared sample assessment); team
 * workspaces develop estimates in chat Thinking instead.
 */
export function ReviewSuggestions({ review, demo, usingReview, onLoad, onManual }: {
  review: Run & { assessment: NonNullable<Run['assessment']> }; demo: boolean; usingReview: boolean;
  onLoad: () => void; onManual: () => void;
}) {
  return <section className="panel stack" aria-label="Suggested assumptions">
    <div><p className="eyebrow">Suggested assumptions</p><h2>Review before you simulate</h2></div>
    {demo && <p className="caption">A prepared example for this fictional update. Check the citation, then confirm or edit the suggestion before simulating.</p>}
    {review.assessment.options.map(suggestion => <div className="evidence-box" key={suggestion.optionId}>
      <h3>{review.input.options.find(option => option.id === suggestion.optionId)?.name}</h3>
      <p>{suggestion.rationale}</p>
      <p className="caption">{suggestion.assumption ? [suggestion.assumption.low, suggestion.assumption.likely, suggestion.assumption.high].join(' / ') + ' ' + review.input.unit + ' · ' +
        resultLabels.noChange.toLowerCase() + ' ' + suggestion.assumption.risk + '%' : 'More supporting data is needed.'}</p>
      {suggestion.citations.map(citation => {
        const item = review.evidence.find(entry => entry.id === citation);
        return item && <details key={item.id}><summary>{item.title}</summary>{evidenceOrigin(item)}
          {item.excerpts.slice(0, 3).map((chunk, index) => <p key={index}>{chunk.locator} · {chunk.text}</p>)}</details>;
      })}
    </div>)}
    {review.assessment.gaps.length > 0 && <p className="warning">{review.assessment.gaps.join(' ')}</p>}
    <div className="actions">
      <button type="button" className="button outline" onClick={onLoad}>Load suggestions into draft</button>
      {usingReview && <button type="button" className="plain" onClick={onManual}>Use manual assumptions</button>}
    </div>
  </section>;
}
