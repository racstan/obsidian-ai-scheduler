import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BackendHost, sendToAI } from '../src/backends';
import { DEFAULT_SETTINGS, parseStoredData } from '../src/settings';
import { extractEdits } from '../src/approval';
import { AISettings } from '../src/types';
import { appendTranscript, linksIn, markUnavailable, transcriptCallout, youtubeLinksIn, youtubeVideoId } from '../src/youtube';

(globalThis as unknown as { window?: typeof globalThis }).window ??= globalThis;

test('YouTube links and video ids are found in text', () => {
	const text = 'See https://www.youtube.com/watch?v=abcdefghijk, https://youtu.be/ABCDEFGHIJK and https://youtu.be/ABCDEFGHIJK again, plus https://example.com/page.';
	assert.deepEqual(youtubeLinksIn(text), ['https://www.youtube.com/watch?v=abcdefghijk', 'https://youtu.be/ABCDEFGHIJK']);
	assert.equal(youtubeVideoId('https://www.youtube.com/watch?v=abcdefghijk&t=5'), 'abcdefghijk');
	assert.equal(youtubeVideoId('https://youtu.be/ABCDEFGHIJK'), 'ABCDEFGHIJK');
	assert.equal(youtubeVideoId('https://youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
	assert.equal(youtubeVideoId('https://example.com'), null);
});

test('linksIn returns unique http(s) links without trailing punctuation, capped at 10', () => {
	assert.deepEqual(linksIn('Read https://a.com/x. Then (https://b.org/y) and https://a.com/x!'), ['https://a.com/x', 'https://b.org/y']);
	const many = Array.from({ length: 15 }, (_, i) => `https://site.com/${i}`).join(' ');
	assert.equal(linksIn(many).length, 10);
	assert.deepEqual(linksIn('no links here'), []);
});

test('appendTranscript adds a folded callout once', () => {
	const once = appendTranscript('# Video\n', 'line one\nline two');
	assert.equal(once, '# Video\n\n> [!quote]- Transcript\n> \n> line one\n> line two\n');
	assert.equal(appendTranscript(once, 'other'), once, 'an existing transcript callout is left alone');
	assert.ok(transcriptCallout(' x ').startsWith('> [!quote]- Transcript'));
});

test('markUnavailable edits the frontmatter only when it can', () => {
	assert.equal(markUnavailable('---\nurl: x\n---\nBody'), '---\ntranscript: "unavailable"\nurl: x\n---\nBody');
	assert.equal(markUnavailable('No frontmatter'), 'No frontmatter');
	const has = '---\nurl: x\ntranscript: none\n---\nBody';
	assert.equal(markUnavailable(has), has);
});

test('append blocks are parsed, with and without a heading', () => {
	const reply = 'Done.\n<ai-scheduler-append path="Notes/A.md">\nAdded text\n</ai-scheduler-append>\n<ai-scheduler-append path="Notes/B.md" heading="Log">\nMore\n</ai-scheduler-append>';
	const { edits, appends, rest } = extractEdits(reply);
	assert.deepEqual(edits, []);
	assert.deepEqual(appends, [
		{ path: 'Notes/A.md', content: 'Added text' },
		{ path: 'Notes/B.md', content: 'More', heading: 'Log' },
	]);
	assert.equal(rest, 'Done.');
	const bad = extractEdits('<ai-scheduler-append heading="x">\nhi\n</ai-scheduler-append>');
	assert.deepEqual(bad.appends, [], 'a block without a path is not an append');
});

function copilotSpy(settings: Partial<AISettings>) {
	const sent: Array<{ prompt: string; urls: unknown[]; chain: string | undefined }> = [];
	const copilot = {
		chatManager: {
			sendMessage: async (prompt: string, context: { urls: unknown[] }, chain?: string) => { sent.push({ prompt, urls: context.urls, chain }); return 'id'; },
			getLLMMessage: () => ({}),
		},
		chainOwner: { getCurrentChainManager: () => ({ runChain: async (_m: unknown, _a: unknown, _u: unknown, done: (m: unknown) => void) => { done({ content: 'reply' }); } }) },
	};
	const host = { app: { plugins: { plugins: { copilot } }, vault: { getAbstractFileByPath: () => null } }, settings: { ...DEFAULT_SETTINGS, backendMode: 'copilot', ...settings } } as unknown as BackendHost;
	return { host, sent };
}

test('Copilot Plus on: sent as copilot_plus with the prompt links as urls', async () => {
	const { host, sent } = copilotSpy({ copilotPlus: true });
	await sendToAI(host, 'Summarise https://example.com/a and https://example.com/a');
	assert.equal(sent[0].chain, 'copilot_plus');
	assert.deepEqual(sent[0].urls, ['https://example.com/a']);
});

test('Copilot Plus off: llm_chain and no urls, as before', async () => {
	const { host, sent } = copilotSpy({});
	await sendToAI(host, 'Summarise https://example.com/a');
	assert.equal(sent[0].chain, 'llm_chain');
	assert.deepEqual(sent[0].urls, []);
	assert.equal(sent[0].prompt, 'Summarise https://example.com/a');
});

test('the Copilot settings are off by default and normalized', () => {
	const settingsOf = (settings: Record<string, unknown>) => parseStoredData({ version: 6, settings, jobs: [] }).settings;
	assert.equal(settingsOf({}).copilotPlus, false);
	assert.equal(settingsOf({}).copilotYoutubeTranscripts, false);
	assert.equal(settingsOf({ copilotPlus: true, copilotYoutubeTranscripts: true }).copilotPlus, true);
	assert.equal(settingsOf({ copilotPlus: 'yes', copilotYoutubeTranscripts: 1 }).copilotPlus, false);
	assert.equal(settingsOf({ copilotYoutubeTranscripts: true }).copilotYoutubeTranscripts, true);
});
