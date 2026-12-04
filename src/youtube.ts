/**
 * YouTube transcripts for the Copilot backend (Copilot Plus).
 *
 * A scheduled task cannot rely on the AI to paste a transcript into a note: an
 * <ai-scheduler-edit> block has to repeat the whole note, so long transcripts
 * are cut off and the edit is dropped. Instead, before the prompt is sent,
 * notes in the task's context that have a YouTube `url` and no transcript get
 * the transcript fetched through Copilot and added verbatim.
 */
import { App, TAbstractFile, TFile, TFolder } from 'obsidian';

/** Copilot's URL helper (Copilot 4.x: chatManager.contextManager.mention). */
export interface CopilotYoutubeSource {
	processYoutubeUrl: (url: string) => Promise<{ transcript?: string; error?: string }>;
}

export interface TranscriptResult {
	added: string[];
	unavailable: string[];
	failed: string[];
}

/** How a found transcript, or a no-captions mark, reaches the note. */
export interface TranscriptWriter {
	/** True when a change for this note is already waiting (so none is queued twice). */
	hasPending: (path: string) => boolean;
	addTranscript: (file: TFile, transcript: string) => Promise<void>;
	markUnavailable: (file: TFile) => Promise<void>;
}

/** Callout used for transcripts; a note that already has one is left alone. */
export const TRANSCRIPT_CALLOUT = '> [!quote]- Transcript';
export const HAS_TRANSCRIPT = /^>\s*\[!quote\][-+]?\s*Transcript/im;
export const UNAVAILABLE_MARK = /^transcript:\s*["']?unavailable["']?\s*$/im;
const YOUTUBE_URL = /^https?:\/\/(?:www\.|m\.)?(?:youtube\.com|youtu\.be)\//i;
const YOUTUBE_LINKS = /https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?[^\s)"'\]>`]+|shorts\/[\w-]{11})|youtu\.be\/[\w-]{11})[^\s)"'\]>`]*/g;
const ANY_LINKS = /https?:\/\/[^\s<>"'`\])]+/g;
/** Notes marked `transcript: unavailable` (or none/no) are skipped. */
const SKIP_VALUE = /^(none|unavailable|no)$/i;
export const MAX_TRANSCRIPTS_PER_RUN = 10;
export const MAX_URLS = 10;

/** Unique YouTube links typed in a prompt. */
export function youtubeLinksIn(text: string): string[] {
	return [...new Set((text.match(YOUTUBE_LINKS) ?? []).map(link => link.replace(/[.,;:!?]+$/, '')))];
}

/** Unique http(s) links typed in a prompt, without trailing punctuation (at most `MAX_URLS`). */
export function linksIn(text: string): string[] {
	const links = (text.match(ANY_LINKS) ?? []).map(link => link.replace(/[.,;:!?]+$/, ''));
	return [...new Set(links)].slice(0, MAX_URLS);
}

export function youtubeVideoId(url: string): string | null {
	const match = /(?:v=|youtu\.be\/|shorts\/)([\w-]{11})/.exec(url);
	return match ? match[1] : null;
}

/** Text to append to a note: the transcript as a folded callout, one quoted line per line. */
export function transcriptCallout(transcript: string): string {
	const quoted = transcript.trim().split(/\r?\n/).map(line => `> ${line}`).join('\n');
	return `${TRANSCRIPT_CALLOUT}\n> \n${quoted}\n`;
}

export function appendTranscript(note: string, transcript: string): string {
	if (HAS_TRANSCRIPT.test(note)) return note;
	return `${note.replace(/\s*$/, '')}\n\n${transcriptCallout(transcript)}`;
}

/** Adds `transcript: "unavailable"` to the frontmatter so the note is skipped next time. */
export function markUnavailable(note: string): string {
	if (!/^---\r?\n/.test(note)) return note;
	const frontmatter = note.split(/\r?\n---/)[0];
	if (/^transcript:/m.test(frontmatter)) return note;
	return note.replace(/^---\r?\n/, '---\ntranscript: "unavailable"\n');
}

function notesIn(app: App, paths: string[]): TFile[] {
	const files: TFile[] = [];
	const add = (file: TFile) => { if (file.extension === 'md' && !files.includes(file)) files.push(file); };
	const walk = (entry: TAbstractFile) => {
		if (entry instanceof TFile) add(entry);
		else if (entry instanceof TFolder) entry.children.forEach(walk);
	};
	for (const path of paths) {
		const entry = app.vault.getAbstractFileByPath(path);
		if (entry) walk(entry);
	}
	return files;
}

/**
 * For each note in the task's context (files, and .md files inside folders)
 * with a YouTube `url` and no transcript, fetches the transcript through
 * Copilot and hands it to `writer`. Videos without captions are marked
 * unavailable; fetch errors leave the note alone (retried next run).
 */
export async function attachYoutubeTranscripts(
	app: App,
	source: CopilotYoutubeSource,
	contextPaths: string[],
	writer: TranscriptWriter,
): Promise<TranscriptResult> {
	const result: TranscriptResult = { added: [], unavailable: [], failed: [] };
	let fetched = 0;
	for (const file of notesIn(app, contextPaths)) {
		if (fetched >= MAX_TRANSCRIPTS_PER_RUN) break;
		const frontmatter = app.metadataCache.getFileCache(file)?.frontmatter ?? {};
		const url = typeof frontmatter.url === 'string' ? frontmatter.url.trim() : '';
		if (!YOUTUBE_URL.test(url)) continue;
		if (SKIP_VALUE.test(String(frontmatter.transcript ?? '').trim())) continue;
		if (writer.hasPending(file.path)) continue;
		if (HAS_TRANSCRIPT.test(await app.vault.cachedRead(file))) continue;
		fetched++;
		const id = youtubeVideoId(url);
		let reply: { transcript?: string; error?: string };
		try {
			reply = await source.processYoutubeUrl(id ? `https://www.youtube.com/watch?v=${id}` : url);
		} catch (error) {
			reply = { error: String(error) };
		}
		const transcript = (reply?.transcript ?? '').trim();
		try {
			if (transcript) {
				await writer.addTranscript(file, transcript);
				result.added.push(file.path);
			} else if (reply?.error) {
				result.failed.push(`${file.path} (${String(reply.error).slice(0, 120)})`);
			} else {
				await writer.markUnavailable(file);
				result.unavailable.push(file.path);
			}
		} catch (error) {
			result.failed.push(`${file.path} (${String(error).slice(0, 120)})`);
		}
	}
	return result;
}

/** Tells the AI what was already handled, so it reports on these notes instead of redoing them. */
export function transcriptNote(result: TranscriptResult, queued = false): string {
	if (!result.added.length && !result.unavailable.length && !result.failed.length) return '';
	const lines = [
		'',
		'',
		'NOTE FROM AI SCHEDULER: Before this prompt, AI Scheduler handled YouTube transcripts for the attached notes directly. Do NOT propose edits to these notes for their transcripts and do NOT call any transcription tool for them; just include them in your report.',
	];
	const how = queued ? 'Transcripts queued for the user to approve' : 'Transcripts added';
	if (result.added.length) lines.push(`${how}: ${result.added.join('; ')}`);
	if (result.unavailable.length) lines.push(`No transcript on YouTube, marked transcript: unavailable: ${result.unavailable.join('; ')}`);
	if (result.failed.length) lines.push(`Could not fetch this run (retried next run): ${result.failed.join('; ')}`);
	return lines.join('\n');
}

/** Explains Copilot's <youtube_video_context> blocks for links typed in the prompt. */
export function youtubeContextNote(links: string[]): string {
	if (!links.length) return '';
	return `\n\nNOTE FROM AI SCHEDULER: Copilot has fetched transcripts for these YouTube links: ${links.join(', ')}. Each arrives in a <youtube_video_context> block with its url. That text IS the video's own transcript, even if it reads like a reaction, commentary or podcast. Use it exactly as given. If a link has no such block, its transcript is unavailable: report that and never invent anything.`;
}
