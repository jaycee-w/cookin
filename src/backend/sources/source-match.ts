/**
 * Transparent relevance matching for new items. A source with topics reports
 * items that mention a topic; a source without topics reports items that
 * mention the decision's own words (question, metric, option names). The
 * matched terms are stored on the signal so the UI can say why it matched.
 */
import type { DecisionInput, EvidenceInput } from '../../shared/decision-schema';

const STOPWORDS = new Set([
  'about', 'above', 'across', 'after', 'again', 'against', 'also', 'among', 'another', 'around', 'because', 'been',
  'before', 'being', 'below', 'between', 'both', 'could', 'does', 'doing', 'down', 'during', 'each', 'either', 'every',
  'from', 'further', 'have', 'having', 'here', 'into', 'itself', 'just', 'keep', 'like', 'make', 'many', 'more', 'most',
  'move', 'much', 'must', 'next', 'once', 'only', 'option', 'options', 'other', 'over', 'same', 'should', 'some',
  'such', 'than', 'that', 'their', 'them', 'then', 'there', 'these', 'they', 'this', 'those', 'through', 'under',
  'until', 'very', 'want', 'were', 'what', 'when', 'where', 'whether', 'which', 'while', 'will', 'with', 'within',
  'without', 'would', 'year', 'years', 'month', 'months', 'current', 'status', 'quo', 'change',
  'behind', 'beyond', 'onto', 'toward', 'towards', 'upon', 'versus',
]);
const MAX_KEYWORDS = 16;
const MAX_TERMS = 8;

/** Lowercase content words of four or more letters from the decision's own wording. */
export function decisionKeywords(draft: Pick<DecisionInput, 'question' | 'metric' | 'options'>) {
  const text = [draft.question, draft.metric, ...draft.options.map(option => option.name)].join(' ').toLowerCase();
  const words = text.match(/[\p{L}\p{N}][\p{L}\p{N}-]{3,}/gu) ?? [];
  return [...new Set(words.filter(word => !STOPWORDS.has(word)))].slice(0, MAX_KEYWORDS);
}

/** "pricing" also finds "price" and "prices"; "reports" finds "reporting". */
function stem(word: string) {
  const stripped = word.replace(/(?:ing|ed|es|s)$/u, '');
  return stripped.length >= 4 ? stripped : word;
}

const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function matchUpdate(item: Pick<EvidenceInput, 'title' | 'excerpts'>, topics: string[], keywords: string[]) {
  const text = [item.title, ...item.excerpts.map(excerpt => excerpt.text)].join(' ').toLowerCase();
  const topicHits = topics.filter(topic => text.includes(topic.toLowerCase()));
  const keywordHits = keywords.filter(keyword => new RegExp('(?<![\\p{L}\\p{N}])' + escape(stem(keyword)), 'u').test(text));
  const matched = topics.length ? topicHits.length > 0 : keywordHits.length > 0;
  const terms = [...new Set([...topicHits.map(topic => topic.toLowerCase()), ...keywordHits])].slice(0, MAX_TERMS);
  return { matched, terms };
}
