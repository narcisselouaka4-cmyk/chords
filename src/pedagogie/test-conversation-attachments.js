import assert from 'node:assert/strict';
import { addAttachment, attachmentsOf, contextSourcesOf, removeAttachment, tutorialsOf, updateAttachment } from './conversation-attachments.js';
import { getHistoryFilePath, listEmptyConversations, loadHistory, saveHistory } from './copilot-history.js';

const updatedAt = '2026-12-04T10:00:00Z';
const legacy = { tutorialPath: '/fixture/tutoriel.mp4', updatedAt, messages: [{ role: 'user', content: 'Explique le début.' }] };
const [tutorial] = attachmentsOf(legacy);
assert.deepEqual(tutorial, {
  id: 'legacy:tutorial:/fixture/tutoriel.mp4', kind: 'tutorial', ref: '/fixture/tutoriel.mp4', title: 'tutoriel.mp4',
  status: 'ready', addedAt: updatedAt,
});
assert.equal(attachmentsOf({ tutorialPath: 'exercice:C6/9' })[0].title, 'C6/9');
assert.equal(attachmentsOf({ tutorialPath: 'C:\\fixture\\cours.mp4' })[0].kind, 'tutorial');
assert.deepEqual(attachmentsOf({ tutorialPath: 'Session_011', source: { key: 'Session_011', fingerprint: '4:abc' } })[0].ref,
  { key: 'Session_011', fingerprint: '4:abc' });
assert.deepEqual(attachmentsOf({ tutorialPath: '__copilot_autonomous__' }), []);
assert.deepEqual(attachmentsOf({ ...legacy, attachments: [] }), []);

const link = { id: 'link', kind: 'youtube', ref: 'https://example.invalid/video', title: 'Deuxième tutoriel', addedAt: updatedAt };
const session = { id: 'midi', kind: 'session', ref: { key: 'Session_015', context: { name: 'Session test' } }, status: 'ready', addedAt: updatedAt };
let history = { ...legacy, attachments: addAttachment(legacy, link) };
history = { ...history, attachments: addAttachment(history, session) };
assert.deepEqual(contextSourcesOf(history).map((item) => item.id), [tutorial.id, session.id]);
assert.equal(addAttachment(history, link), history.attachments);
assert.equal(addAttachment(history, { ...link, id: 'invalid', kind: 'bogus' }), history.attachments);
const processing = updateAttachment(history, link.id, { status: 'processing', progress: 1.2, id: 'ignored' });
assert.equal(processing[1].progress, 1);
assert.equal(processing[1].status, 'processing');
assert.equal(history.attachments[1].status, 'pending');
history = { ...history, attachments: processing };
assert.deepEqual(tutorialsOf(history).map((item) => item.id), [tutorial.id, link.id]);
assert.deepEqual(contextSourcesOf(history).map((item) => item.id), [tutorial.id, link.id, session.id]);
const failed = { ...history, attachments: updateAttachment(history, link.id, { status: 'failed', error: 'Interrompu' }) };
assert.equal(failed.attachments[1].error, 'Interrompu');
assert.equal(contextSourcesOf(failed).length, 2);
assert.equal(updateAttachment(failed, link.id, { status: 'ready' })[1].error, undefined);
assert.equal(removeAttachment(history, 'absent'), history.attachments);
assert.deepEqual(removeAttachment(history, link.id).map((item) => item.id), [tutorial.id, session.id]);
assert.deepEqual(attachmentsOf(legacy), [tutorial]);

const files = new Map();
globalThis.window = { electronAPI: { files: {
  homeDir: async () => '/fixture',
  ensureDir: async () => true,
  readFile: async (path) => files.get(path),
  readDir: async () => [...files.keys()].map((path) => ({ name: path.split('/').pop() })),
  writeFile: async (path, payload) => files.set(path, JSON.stringify(payload)),
} } };
const path = await getHistoryFilePath('conv_fixture');
files.set(path, JSON.stringify(legacy));
const old = await loadHistory('conv_fixture');
assert.deepEqual(old.attachments, [tutorial]);
assert.deepEqual(old.messages, legacy.messages);
assert.equal(files.get(path), JSON.stringify(legacy));
assert(await saveHistory(old.conversationId, old.tutorialPath, old.messages, { attachments: history.attachments }));
assert.deepEqual((await loadHistory(old.conversationId)).attachments, history.attachments);
assert(await saveHistory(old.conversationId, old.tutorialPath, old.messages, { attachments: [] }));
assert.deepEqual((await loadHistory(old.conversationId)).attachments, []);
assert(await saveHistory('conv_only_attachment', '__copilot_autonomous__', [], { attachments: [session] }));
assert.deepEqual((await loadHistory('conv_only_attachment')).attachments, [session]);
assert.deepEqual(await listEmptyConversations(), []);
console.log('Pièces jointes : migration, états, filtrage et persistance vérifiés.');
