// La liste principale ne porte que la branche affichée. Les suites sont archivées
// à l'endroit où elles divergent, avec leurs propres versions éventuelles.
export function versionInfo(messages, index) {
  const question = Number.isInteger(index) ? messages[index] : null;
  if (question?.role !== 'user') return { current: 0, count: 0 };
  const count = question.versions?.length || 1;
  const current = question.versionIndex;
  return { current: Number.isInteger(current) && current >= 0 && current < count ? current : 0, count };
}

function archiveCurrent(messages, index, current) {
  const question = messages[index];
  const versions = [...(question.versions || [])];
  versions[current] = { content: question.content, tail: messages.slice(index + 1).filter((message) => !message.isTyping) };
  return versions;
}

export function editUserMessage(messages, index, newText) {
  const { current, count } = versionInfo(messages, index);
  const content = typeof newText === 'string' ? newText.trim() : '';
  if (!count || !content) return messages;
  const versions = archiveCurrent(messages, index, current);
  versions.push({ content, tail: [] });
  return [...messages.slice(0, index), { ...messages[index], content, versions, versionIndex: versions.length - 1 }];
}

export function selectVersion(messages, index, versionIndex) {
  const { current, count } = versionInfo(messages, index);
  if (!Number.isInteger(versionIndex) || versionIndex < 0 || versionIndex >= count || versionIndex === current) return messages;
  const versions = archiveCurrent(messages, index, current);
  const { content, tail } = versions[versionIndex];
  versions[versionIndex] = { content, tail: [] };
  return [...messages.slice(0, index), { ...messages[index], content, versions, versionIndex }, ...tail];
}

export function regenerateLastResponse(messages) {
  const index = messages.findLastIndex((message) => message.role === 'user');
  if (!messages.slice(index + 1).some((message) => message.role === 'assistant' && !message.isTyping)) return messages;
  return editUserMessage(messages, index, messages[index]?.content);
}
