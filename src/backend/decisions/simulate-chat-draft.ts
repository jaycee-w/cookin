import { randomUUID } from 'node:crypto';
import { chatQuestionDraftKey } from '../../shared/chat-questions';
import { chatDraft, type ChatDraft } from '../../shared/simulate-chat';
import type { ChatPatchOutput } from './simulate-chat-prompt';

const blankImpact = () => ({ low: null, likely: null, high: null, risk: null });

export function applyChatTurn(input: ChatDraft, output: ChatPatchOutput) {
  const draft = structuredClone(input);
  const textFields = new Set<string>();
  for (const edit of output.text) {
    if (textFields.has(edit.field)) throw new Error('Provide each text field once.');
    textFields.add(edit.field);
    if (edit.field === 'direction') {
      if (edit.value !== 'higher' && edit.value !== 'lower') throw new Error('Direction must be higher or lower.');
      draft.direction = edit.value;
    } else draft[edit.field] = edit.value;
  }

  const optionIds = new Set<string>();
  for (const id of output.removeOptions) {
    if (optionIds.has(id) || !draft.options.some(option => option.id === id)) throw new Error('Unknown or duplicate option removal.');
    optionIds.add(id);
    draft.options = draft.options.filter(option => option.id !== id);
  }
  for (const edit of output.options) {
    const existing = edit.id === null
      ? draft.options.find(option => option.name.toLowerCase() === edit.name.toLowerCase()) ?? draft.options.find(option => !option.name.trim())
      : draft.options.find(option => option.id === edit.id);
    if ((edit.id !== null && !existing) || (existing && optionIds.has(existing.id))) throw new Error('Unknown or duplicate option edit.');
    if (existing) {
      optionIds.add(existing.id);
      existing.name = edit.name;
      existing.description = edit.description;
    } else draft.options.push({ id: randomUUID(), name: edit.name, description: edit.description, assumption: blankImpact() });
  }
  while (draft.options.length < 2) draft.options.push({ id: randomUUID(), name: '', description: '', assumption: blankImpact() });

  const numberFields = new Set<string>();
  const affectedOptions = new Set<string>();
  for (const edit of output.numbers) {
    if (edit.field === 'low' || edit.field === 'likely' || edit.field === 'high' || edit.field === 'risk') {
      const option = draft.options.find(option => edit.optionId ? option.id === edit.optionId : option.name === edit.optionName);
      if (!option) throw new Error('Unknown assumption option.');
      const key = option.id + ':' + edit.field;
      if (numberFields.has(key)) {
        if (option.assumption[edit.field] === edit.value) continue;
        throw new Error('Provide each numeric field once with a consistent value.');
      }
      numberFields.add(key);
      affectedOptions.add(option.id);
      option.assumption[edit.field] = edit.value;
    } else {
      if (edit.optionId || edit.optionName) throw new Error('Decision values cannot refer to an option.');
      if (numberFields.has(edit.field)) {
        if (draft[edit.field] === edit.value) continue;
        throw new Error('Provide each numeric field once with a consistent value.');
      }
      numberFields.add(edit.field);
      draft[edit.field] = edit.value;
    }
  }

  chatDraft.parse(draft);
  if (numberFields.has('horizon') && draft.horizon !== null && (!Number.isInteger(draft.horizon) || draft.horizon < 1 || draft.horizon > 24)) {
    throw new Error('The forecast horizon must be 1–24 whole months.');
  }
  for (const option of draft.options.filter(option => affectedOptions.has(option.id))) {
    const { low, likely, high, risk } = option.assumption;
    if (risk !== null && (risk < 0 || risk > 100)) throw new Error('Execution risk must be between 0 and 100.');
    const values = [low, likely, high].filter(value => value !== null);
    if (values.some((value, index) => index > 0 && value < values[index - 1])) throw new Error('Option effects must satisfy low ≤ likely ≤ high.');
  }
  if (output.questions && new Set(output.questions.fields.map(field => field.id)).size !== output.questions.fields.length) {
    throw new Error('Question field IDs must be unique.');
  }
  return {
    draft, changed: JSON.stringify(draft) !== JSON.stringify(input), reply: output.reply,
    questions: output.questions ? { ...output.questions, draftKey: chatQuestionDraftKey(draft) } : null,
  };
}
