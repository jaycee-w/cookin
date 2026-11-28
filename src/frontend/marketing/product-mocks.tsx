import { CookinMark, FileIcon, News, Paperclip } from '@/frontend/common/icons';
import { AI_PERMISSION, resultLabels } from '@/frontend/common/result-copy';
import { sampleDecision, sampleResult } from '@/shared/packaging-sample';
import { dataColors } from './data-colors';

/*
 * Static HTML pictures of the real product surfaces, built from the same
 * classes as the app. They illustrate; they are not interactive.
 */

export function ChatMock() {
  return <div className="mock" aria-label="Example conversation">
    <p className="mock-bubble">{sampleDecision.question} Compare it with keeping reports in Pro, or gating exports only.</p>
    <div className="mock-reply">
      <span className="chat-avatar"><CookinMark size={14} /></span>
      <p>I’ll compare three options on monthly recurring revenue over six months. Attach your billing export so today’s baseline comes from your own numbers.</p>
    </div>
    <span className="mock-chip"><Paperclip size={12} /> billing-export-oct.csv</span>
  </div>;
}

export function EvidenceMock() {
  const rows = [
    { icon: FileIcon, title: 'Reporting adoption by plan', on: true },
    { icon: FileIcon, title: 'Notes from expansion calls', on: true },
    { icon: News, title: 'Fieldwork release notes', on: false },
  ];
  return <div className="mock" aria-label="Example evidence list">
    {rows.map(({ icon: Icon, title, on }) => <div className="mock-row" key={title}>
      <Icon /><span>{title}</span><span className="caption">{AI_PERMISSION}</span><span className="mock-toggle" data-on={on} />
    </div>)}
    <p className="caption">Each file and source has its own AI permission. Off means the AI never sees it.</p>
  </div>;
}

export function ResultsMock() {
  return <div className="mock" aria-label="Example results">
    <p className="eyebrow">{resultLabels.targetHit}</p>
    {sampleResult.options.map((option, index) => <div className="mock-bar" key={option.id}>
      <span>{option.name}</span>
      <b style={{ width: Math.max(2, option.targetHit * 100) + '%', background: dataColors[index] }} />
      <em>{Math.round(option.targetHit * 100)}%</em>
    </div>)}
    <p className="caption">Saved with its inputs, sources and seed, so the next version is comparable.</p>
  </div>;
}

/** An update card as it appears in a decision's Updates tab, with the assumption it may change. */
export function UpdateMock() {
  return <figure className="update-example">
    <div className="update-card-head">
      <span className="format-badge"><News size={14} /> News</span>
      <span className="status-pill status-healthy">New update</span>
    </div>
    <h3>Fieldwork adds reporting to its mid-tier plan</h3>
    <p className="caption">Fieldwork added advanced reports to its mid-tier plan. Scheduled exports still require enterprise access.</p>
    <p className="update-why"><span className="inline-label">Matched</span> reporting · mid-tier · enterprise</p>
    <div className="assumption-change">
      <span className="eyebrow">May affect</span>
      <span>Move to Enterprise · likely extra MRR</span>
      <strong><s>$56,000</s> → $30,000 after review</strong>
    </div>
    <div className="actions" aria-hidden="true">
      <span className="button primary small">Review impact</span>
      <span className="button outline small">Add as evidence</span>
      <span className="button quiet small">Dismiss</span>
    </div>
    <figcaption className="caption">Fictional example. A revised run records that it was “Revised after” this update.</figcaption>
  </figure>;
}
