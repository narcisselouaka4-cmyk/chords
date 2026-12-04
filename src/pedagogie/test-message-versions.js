import assert from 'node:assert/strict';
import { buildConversationMemory } from './copilot-memory.js';
import { editUserMessage, regenerateLastResponse, selectVersion, versionInfo } from './message-versions.js';

const user = (content) => ({ role: 'user', content });
const answer = (content) => ({ role: 'assistant', content });
const original = [user('Question 1'), answer('Réponse 1'), user('Ancienne question 2'), answer('Réponse 2'), user('Question 3'), answer('Réponse 3')];
const snapshot = JSON.stringify(original);
assert.deepEqual(versionInfo(original, 2), { current: 0, count: 1 });
assert.deepEqual(versionInfo(original, 1), { current: 0, count: 0 });
assert.equal(editUserMessage(original, 1, 'Réponse modifiée'), original);
assert.equal(editUserMessage(original, 2, '  '), original);

let revised = editUserMessage(original, 2, ' Nouvelle question 2 ');
assert.equal(revised.length, 3);
assert.deepEqual(revised.slice(0, 2), original.slice(0, 2));
assert.equal(revised[2].content, 'Nouvelle question 2');
assert.deepEqual(revised[2].versions[0].tail, original.slice(3));
assert.deepEqual(versionInfo(revised, 2), { current: 1, count: 2 });
assert.deepEqual(buildConversationMemory(revised).questions, ['Question 1', 'Nouvelle question 2']);
assert.equal(selectVersion(revised, 2, 1), revised);
assert.equal(selectVersion(revised, 2, 8), revised);
revised.push(answer('Réponse remaniée'), user('Nouvelle suite'));

const restored = selectVersion(JSON.parse(JSON.stringify(revised)), 2, 0);
assert.deepEqual(restored.map((message) => message.content), original.map((message) => message.content));
assert.deepEqual(versionInfo(restored, 2), { current: 0, count: 2 });
assert.deepEqual(buildConversationMemory(restored).questions, ['Question 1', 'Ancienne question 2', 'Question 3']);
assert.deepEqual(selectVersion(restored, 2, 1).map((message) => message.content), revised.map((message) => message.content));

const finalEdit = editUserMessage(original, 4, 'Autre dernière question');
assert.equal(finalEdit.length, 5);
assert.deepEqual(finalEdit[4].versions[0].tail, original.slice(5));

const regenerated = regenerateLastResponse(original);
assert.equal(regenerated.length, 5);
assert.equal(regenerated[4].content, original[4].content);
assert.deepEqual(versionInfo(regenerated, 4), { current: 1, count: 2 });
assert.deepEqual(regenerated[4].versions[0].tail, original.slice(5));
assert.equal(regenerateLastResponse(finalEdit), finalEdit);

const nested = editUserMessage(restored, 0, 'Autre première question');
const nestedRestored = selectVersion(JSON.parse(JSON.stringify(nested)), 0, 0);
assert.deepEqual(versionInfo(nestedRestored, 2), { current: 0, count: 2 });
assert.deepEqual(selectVersion(nestedRestored, 2, 1).map((message) => message.content), revised.map((message) => message.content));
assert.equal(JSON.stringify(original), snapshot);
console.log('Versions : édition, régénération, branches imbriquées, mémoire et sérialisation vérifiées.');
