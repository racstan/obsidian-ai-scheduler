import { PluginSettingTab, App, Setting, Notice, TextComponent } from 'obsidian';
import { AISchedulerPlugin } from '../main';
import { AISettings, BACKEND_INFO, BackendMode, isClaudianBackend } from '../types';
import { errorText } from '../util';
import { validClock } from '../schedule';
import { ChangelogModal } from './ChangelogModal';
import { FolderSuggest } from './folderSuggest';
import { renderCalendarSettings } from './calendarSettings';

/** Adds the type-or-pick folder dropdown to a settings text field. */
function withFolderSuggest(app: App, text: TextComponent): TextComponent {
	new FolderSuggest(app, text.inputEl);
	return text;
}

type SettingsTabId = 'general' | 'tasks' | 'reviews' | 'calendars' | 'about';

const TABS: Array<{ id: SettingsTabId; label: string }> = [
	{ id: 'general', label: 'General' },
	{ id: 'tasks', label: 'Tasks & results' },
	{ id: 'reviews', label: 'Reviews' },
	{ id: 'calendars', label: 'Calendars' },
	{ id: 'about', label: 'About' },
];

export class AssistantSettingTab extends PluginSettingTab {
	plugin: AISchedulerPlugin;
	/** The open tab; kept while the settings window is open. */
	private tab: SettingsTabId = 'general';

	constructor(app: App, plugin: AISchedulerPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	getSettingDefinitions() {
		return []; // Return empty array to suppress the missing method warning until fully migrated to declarative settings
	}

	renderBackendStatus(containerEl: HTMLElement): void {
		const mode = this.plugin.settings.backendMode;
		if (mode === 'none' || !mode) return;

		const info = BACKEND_INFO[mode];
		const setting = new Setting(containerEl)
			.setName('Backend connection status')
			.setDesc('Checking readiness...');
		const update = (result: { ok: boolean; needsInstall: boolean; message: string; githubUrl?: string }) => {
			setting.setDesc('');
			const desc = setting.descEl;
			desc.empty();
			desc.addClass(result.ok ? 'ai-scheduler-status-ok' : 'ai-scheduler-status-error');
			desc.createSpan({ text: result.message });
			if (!result.ok && result.needsInstall) {
				desc.createSpan({ text: ' ' });
				const link = desc.createEl('a', { text: `Open ${info.name} on GitHub`, href: result.githubUrl || info.githubUrl });
				link.target = '_blank';
			}
		};
		const installed = mode === 'copilot'
			? Boolean(this.plugin.getCopilotPlugin())
			: Boolean(this.plugin.getClaudianPlugin());
		if (!installed) {
			update({ ok: false, needsInstall: true, message: `${info.name} is not installed or enabled.`, githubUrl: info.githubUrl });
			return;
		}
		void Promise.resolve(this.plugin.checkBackendSetup()).then(update).catch(error => {
			update({ ok: false, needsInstall: false, message: errorText(error), githubUrl: info.githubUrl });
		});
	}

	override display(): void {
		this.renderSettings();
	}

	renderSettings(): void {
		const { containerEl } = this;
		// Re-rendering after a toggle must not jump back to the top of the page.
		const scrollTop = containerEl.scrollTop;
		containerEl.empty();
		window.requestAnimationFrame(() => { containerEl.scrollTop = scrollTop; });

		const nav = containerEl.createDiv({ cls: 'ai-scheduler-settings-tabs', attr: { role: 'tablist' } });
		for (const tab of TABS) {
			const button = nav.createEl('button', { cls: 'ai-scheduler-settings-tab', text: tab.label, attr: { role: 'tab', 'aria-selected': String(tab.id === this.tab) } });
			if (tab.id === this.tab) button.addClass('is-active');
			button.onclick = () => {
				this.tab = tab.id;
				containerEl.scrollTop = 0;
				this.renderSettings();
			};
		}
		const panel = containerEl.createDiv({ cls: 'ai-scheduler-settings-panel', attr: { role: 'tabpanel' } });
		if (this.tab === 'general') this.renderGeneral(panel);
		else if (this.tab === 'tasks') this.renderTasks(panel);
		else if (this.tab === 'reviews') this.renderReviews(panel);
		else if (this.tab === 'calendars') renderCalendarSettings(panel, this.plugin, () => this.renderSettings());
		else this.renderAbout(panel);
	}

	/** AI backend, when tasks run, and notifications. */
	private renderGeneral(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('AI backend & models').setHeading();
		containerEl.createEl('p', {
			text: 'Choose which AI plugin AI Scheduler uses to execute tasks, plan schedules, and generate reviews.',
			cls: 'ai-scheduler-subtitle',
		});

		new Setting(containerEl)
			.setName('AI backend')
			.setDesc(`Select ${BACKEND_INFO.claudian.name}, ${BACKEND_INFO['oh-my-claudian'].name} or ${BACKEND_INFO.copilot.name}. Providers and models are set up in that plugin's own settings.`)
			.addDropdown(dropdown => dropdown
				.addOption('none', 'Select an AI backend...')
				.addOption('claudian', BACKEND_INFO.claudian.name)
				.addOption('oh-my-claudian', BACKEND_INFO['oh-my-claudian'].name)
				.addOption('copilot', BACKEND_INFO.copilot.name)
				.setValue(this.plugin.settings.backendMode || 'none')
				.onChange(value => {
					void (async () => {
						this.plugin.settings.backendMode = value as BackendMode;
						await this.plugin.saveState();
						this.renderSettings();
					})();
				}));

		const mode = this.plugin.settings.backendMode;

		if (mode === 'none' || !mode) {
			const infoBox = containerEl.createDiv({ cls: 'ai-scheduler-card ai-scheduler-card-flush' });
			infoBox.createDiv({
				cls: 'ai-scheduler-hint',
				text: '👉 Select an AI backend above to configure your AI models and connections. AI Scheduler connects to your installed Claudian, Oh My Claudian or Copilot plugin.',
			});
		} else if (mode === 'copilot') {
			this.renderBackendStatus(containerEl);
			const infoBox = containerEl.createDiv({ cls: 'ai-scheduler-card ai-scheduler-card-flush' });
			infoBox.createDiv({
				cls: 'ai-scheduler-hint',
				text: 'Copilot uses the active model and provider set in its own settings.',
			});
			new Setting(containerEl)
				.setName('Send tasks in plus mode')
				.setDesc('Needs a Copilot plus licence. Lets Copilot fetch the web pages and YouTube videos linked in a task. Off by default.')
				.addToggle(toggle => toggle.setValue(this.plugin.settings.copilotPlus).onChange(value => {
					void (async () => {
						this.plugin.settings.copilotPlus = value;
						await this.plugin.saveState();
						this.renderSettings();
					})();
				}));
			if (this.plugin.settings.copilotPlus) {
				new Setting(containerEl)
					.setName('Fetch YouTube transcripts for notes in a task')
					.setDesc('Before a task runs, notes in its context whose url property is a YouTube link get the video transcript added as a folded callout (through approval when ask-before-changing is on). Videos without captions are marked transcript: unavailable. Up to 10 per run.')
					.addToggle(toggle => toggle.setValue(this.plugin.settings.copilotYoutubeTranscripts).onChange(value => {
						void (async () => {
							this.plugin.settings.copilotYoutubeTranscripts = value;
							await this.plugin.saveState();
						})();
					}));
			}
		} else if (isClaudianBackend(mode)) {
			this.renderBackendStatus(containerEl);
			const name = BACKEND_INFO[mode].name;

			new Setting(containerEl)
				.setName(`Available ${name} models`)
				.setDesc(`The models ${name} offers: the visible models of each provider enabled in its settings. Refresh after changing them there.`)
				.addButton(button => button.setButtonText('Refresh models').onClick(() => {
					void (async () => {
						button.setDisabled(true);
						try {
							await this.plugin.refreshModels();
							new Notice(`${name} model list refreshed.`);
							this.renderSettings();
						} catch (error) {
							new Notice(`Could not refresh models: ${errorText(error)}`, 8000);
							button.setDisabled(false);
						}
					})();
				}));

			const models = this.plugin.getModelOptions();

			const addModelSetting = (name: string, desc: string, key: 'planningModel' | 'executionModel' | 'dailyReviewModel' | 'nightlyReviewModel') => new Setting(containerEl)
				.setName(name)
				// A model removed in the backend can't be used any more; say so instead of silently blanking it.
				.setDesc(this.plugin.settings[key] && !models.some(model => model.value === this.plugin.settings[key])
					? `${desc} The model chosen before is no longer available in ${name}: pick one from the list.`
					: desc)
				.addDropdown(dropdown => {
					dropdown.addOption('', models.length ? 'Select a model' : `No models found - open ${name}`);
					models.forEach(model => { dropdown.addOption(model.value, model.label); });
					const selected = this.plugin.settings[key] || '';
					dropdown.setValue(models.some(model => model.value === selected) ? selected : '');
					dropdown.onChange(value => {
						void (async () => {
							this.plugin.settings[key] = value;
							await this.plugin.saveState();
						})();
					});
				});

			addModelSetting('Planning model', 'Used when Ask AI to plan creates tasks and when AI updates a task.', 'planningModel');
			addModelSetting('Scheduled task model', 'Used when an enabled task runs, including tasks created by the planner.', 'executionModel');
			addModelSetting('Daily preview model', 'Used by Run daily preview.', 'dailyReviewModel');
			if (this.plugin.settings.nightlyReviewEnabled) {
				addModelSetting('Periodic review model', 'Used by recurring periodic reviews and the Run AI periodic review now command.', 'nightlyReviewModel');
			}
		}

		new Setting(containerEl).setName('Dashboard').setHeading();
		new Setting(containerEl)
			.setName('Open the dashboard in')
			.setDesc('Where the ribbon icon, the status bar and the open dashboard command show it. In the sidebar it stays open next to your notes; drag its tab to move it to the left sidebar.')
			.addDropdown(dropdown => dropdown
				.addOption('sidebar', 'The sidebar')
				.addOption('modal', 'A window')
				.setValue(this.plugin.settings.dashboardLocation)
				.onChange(value => {
					void (async () => {
						this.plugin.settings.dashboardLocation = value === 'modal' ? 'modal' : 'sidebar';
						await this.plugin.saveState();
					})();
				}));

		new Setting(containerEl).setName('Running tasks').setHeading();
		new Setting(containerEl)
			.setName('Run scheduled tasks on this device')
			.setDesc('Applies to this device only and is not synced. If several devices share this vault through sync, turn it on for one of them so each task runs once. Phones and tablets start with it off. Running a task by hand works on any device where your AI backend is available.')
			.addToggle(toggle => toggle.setValue(this.plugin.runsTasksHere).onChange(value => {
				this.plugin.setRunsTasksHere(value);
			}));

		new Setting(containerEl)
			.setName('Pause all tasks')
			.setDesc(this.plugin.settings.paused
				? 'Paused: no task starts on its own. On resume, runs missed while paused follow the catch-up setting below.'
				: 'Stops every task from starting on its own until you resume. The dashboard also offers timed pauses.')
			.addButton(button => button
				.setButtonText(this.plugin.settings.paused ? 'Resume' : 'Pause')
				.onClick(async () => {
					if (this.plugin.settings.paused) await this.plugin.resumeAll();
					else await this.plugin.pauseAll(null);
					this.renderSettings();
				}));

		new Setting(containerEl)
			.setName('Quiet hours')
			.setDesc('Tasks that fall due during these hours wait and run when they end. Starting a task by hand still works.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.quietHoursEnabled).onChange(value => {
				void (async () => {
					this.plugin.settings.quietHoursEnabled = value;
					await this.plugin.saveState();
					this.renderSettings();
				})();
			}));

		if (this.plugin.settings.quietHoursEnabled) {
			const clock = (key: 'quietStart' | 'quietEnd', name: string, desc: string) => new Setting(containerEl)
				.setName(name)
				.setDesc(desc)
				.addText(text => {
					text.inputEl.type = 'time';
					text.setValue(this.plugin.settings[key]).onChange(value => {
						if (!validClock(value)) return;
						void (async () => {
							this.plugin.settings[key] = value;
							await this.plugin.saveState();
						})();
					});
				});
			clock('quietStart', 'Quiet hours start', 'For example 23:00.');
			clock('quietEnd', 'Quiet hours end', 'For example 07:00. An end earlier than the start means the next morning.');
		}

		new Setting(containerEl)
			.setName('Run missed jobs after startup')
			.setDesc('Off by default. Enable only if you explicitly want AI work to run after Obsidian was closed.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.catchUpOnStart).onChange(value => {
				void (async () => {
					this.plugin.settings.catchUpOnStart = value;
					await this.plugin.saveState();
					this.renderSettings();
				})();
			}));

		if (this.plugin.settings.catchUpOnStart) {
			new Setting(containerEl)
				.setName('Startup catch-up window (hours)')
				.setDesc('Only jobs missed within this window will run after startup.')
				.addText(text => text.setValue(String(this.plugin.settings.catchUpHours)).onChange(value => {
					void (async () => {
						this.plugin.settings.catchUpHours = Math.max(1, Number.parseInt(value, 10) || 24);
						await this.plugin.saveState();
					})();
				}));
		}

		new Setting(containerEl).setName('Notifications').setHeading();
		new Setting(containerEl)
			.setName('In-app completion notices')
			.setDesc('Show an Obsidian notice when an AI job or review finishes.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.notifyOnCompletion).onChange(value => {
				void (async () => {
					this.plugin.settings.notifyOnCompletion = value;
					await this.plugin.saveState();
				})();
			}));

		new Setting(containerEl)
			.setName('System desktop notifications')
			.setDesc('Send native OS desktop notifications (Windows / macOS / Linux) when tasks finish or fail.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.systemNotifications).onChange(value => {
				void (async () => {
					this.plugin.settings.systemNotifications = value;
					await this.plugin.saveState();
				})();
			}));

		new Setting(containerEl)
			.setName('Show the next run in the status bar')
			.setDesc('When nothing is running, the status bar shows when the next task runs (or that AI Scheduler is paused or in quiet hours). Click it to open the dashboard.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.statusBarNextRun).onChange(value => {
				void (async () => {
					this.plugin.settings.statusBarNextRun = value;
					await this.plugin.saveState();
				})();
			}));
	}

	/** Where results go, approval, the activity log and schedule notes. */
	private renderTasks(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Results').setHeading();
		new Setting(containerEl)
			.setName('Default output folder')
			.setDesc('Vault folder where AI task results are saved when a prompt does not specify a save location. If empty, defaults to "AI Scheduler".')
			.addText(text => withFolderSuggest(this.app, text)
				.setPlaceholder('AI Scheduler')
				.setValue(this.plugin.settings.defaultOutputFolder)
				.onChange(value => {
					void (async () => {
						this.plugin.settings.defaultOutputFolder = value.trim();
						await this.plugin.saveState();
					})();
				}));

		new Setting(containerEl)
			.setName('Ask before changing existing notes')
			.setDesc('On by default. Changes a task would make to a note that already exists (adding its result, replacing its result note, or an edit the AI proposes) wait on the dashboard until you approve them. New notes are still created right away. If your AI backend edits a note itself anyway, the run history says so.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.approvalMode).onChange(value => {
				void (async () => {
					this.plugin.settings.approvalMode = value;
					await this.plugin.saveState();
				})();
			}));

		new Setting(containerEl).setName('Activity log').setHeading();
		new Setting(containerEl)
			.setName('Enable task activity logging')
			.setDesc('Record every task execution in a centralized Markdown log table with serial number, timestamp, execution status, and links to modified/created files.')
			.addToggle(toggle => toggle
				.setValue(this.plugin.settings.taskLoggingEnabled)
				.onChange(value => {
					void (async () => {
						this.plugin.settings.taskLoggingEnabled = value;
						await this.plugin.saveState();
						this.renderSettings();
					})();
				}));

		if (this.plugin.settings.taskLoggingEnabled) {
			new Setting(containerEl)
				.setName('Task log folder')
				.setDesc('Vault folder where "AI SCHEDULER LOGS.md" is stored. Leave blank to use the default output folder.')
				.addText(text => withFolderSuggest(this.app, text)
					.setPlaceholder(this.plugin.getDefaultOutputFolder())
					.setValue(this.plugin.settings.taskLogFolder)
					.onChange(value => {
						void (async () => {
							this.plugin.settings.taskLogFolder = value.trim();
							await this.plugin.saveState();
						})();
					}));
		}

		new Setting(containerEl).setName('Vault schedule notes (optional)').setHeading();
		new Setting(containerEl)
			.setName('Keep schedule notes in my vault')
			.setDesc('Off by default. When enabled, every task gets a Markdown note whose frontmatter holds its schedule and prompt — edit the note or the dashboard, both stay in sync. Note: deleting a task note in Obsidian permanently removes that task.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.scheduleNotesEnabled).onChange(value => {
				void (async () => {
					this.plugin.settings.scheduleNotesEnabled = value;
					await this.plugin.saveState();
					if (value) {
						try {
							const written = await this.plugin.notesSync.syncAll();
							new Notice(written ? `Schedule notes created or updated in ${this.plugin.settings.scheduleFolder}.` : 'Schedule notes are up to date.');
						} catch (error) {
							new Notice(`Could not write schedule notes: ${errorText(error)}`, 8000);
						}
					}
					this.renderSettings();
				})();
			}));

		if (this.plugin.settings.scheduleNotesEnabled) {
			new Setting(containerEl)
				.setName('Schedule notes folder')
				.setDesc('Existing notes keep working after a rename of this folder; new notes are created here.')
				.addText(text => withFolderSuggest(this.app, text).setValue(this.plugin.settings.scheduleFolder).onChange(value => {
					void (async () => {
						this.plugin.settings.scheduleFolder = value.trim() || 'AI Schedules';
						await this.plugin.saveState();
					})();
				}));
			new Setting(containerEl)
				.setName('Sync notes now')
				.setDesc('Reconcile all task notes with the current schedule, including notes created by hand.')
				.addButton(button => button.setButtonText('Sync now').onClick(() => {
					void (async () => {
						button.setDisabled(true);
						try {
							const written = await this.plugin.notesSync.syncAll();
							new Notice(written ? `${written} note(s) reconciled.` : 'All schedule notes are up to date.');
						} catch (error) {
							new Notice(`Could not sync schedule notes: ${errorText(error)}`, 8000);
						}
						button.setDisabled(false);
					})();
				}));
		}

	}

	/** Periodic vault reviews. */
	private renderReviews(containerEl: HTMLElement): void {
		const mode = this.plugin.settings.backendMode;
		if (!mode || mode === 'none') {
			containerEl.createDiv({ cls: 'ai-scheduler-hint ai-scheduler-settings-note', text: 'Choose an AI backend on the General tab first.' });
			return;
		}
		{
			new Setting(containerEl).setName('Periodic vault reviews').setHeading();
			containerEl.createEl('p', {
				text: 'Autonomous vault intelligence: Periodically synthesizes notes created or modified across your vault and saves timestamped Markdown reports in your periodic review folder.',
				cls: 'ai-scheduler-subtitle',
			});

			const warningBox = containerEl.createDiv({ cls: 'ai-scheduler-warning-callout' });
			warningBox.createSpan({ cls: 'ai-scheduler-warning-icon', text: '⚠️' });
			const warningBody = warningBox.createDiv({ cls: 'ai-scheduler-warning-body' });
			warningBody.createDiv({
				cls: 'ai-scheduler-warning-title',
				text: 'Important note on computer sleep and scheduled tasks',
			});
			warningBody.createEl('p', {
				text: 'Periodic reviews and scheduled AI tasks execute locally inside Obsidian on your computer. If your computer is turned off or in sleep mode at the scheduled time, the review will not trigger. To automatically run missed reviews when you reopen Obsidian, turn on the setting to run missed jobs after startup on the general tab.',
			});

			new Setting(containerEl)
				.setName('Enable periodic AI review')
				.setDesc('Automated recurring synthesis: Reviews recent notes and vault changes according to your chosen frequency, saving timestamped summaries to your periodic review folder.')
				.addToggle(toggle => toggle.setValue(this.plugin.settings.nightlyReviewEnabled).onChange(value => {
					void (async () => {
						const previous = this.plugin.settings.nightlyReviewEnabled;
						try {
							this.plugin.settings.nightlyReviewEnabled = value;
							await this.plugin.ensurePeriodicReviewJob();
							await this.plugin.saveState();
							new Notice(value ? 'Periodic AI review enabled.' : 'Periodic AI review disabled.');
							this.renderSettings();
						} catch (error) {
							this.plugin.settings.nightlyReviewEnabled = previous;
							toggle.setValue(previous);
							new Notice(`Could not change periodic review: ${errorText(error)}`, 8000);
						}
					})();
				}));

			if (this.plugin.settings.nightlyReviewEnabled) {
				new Setting(containerEl)
					.setName('Review frequency & cadence')
					.setDesc('Choose how often the periodic review should execute.')
					.addDropdown(dropdown => dropdown
						.addOption('daily', 'Daily (at chosen time)')
						.addOption('weekly', 'Weekly (on specific days)')
						.addOption('every-n-days', 'Every n days')
						.addOption('hourly', 'Hourly / interval (every n hours)')
						.setValue(this.plugin.settings.periodicReviewCadence || 'daily')
						.onChange(value => {
							void (async () => {
								this.plugin.settings.periodicReviewCadence = value as AISettings['periodicReviewCadence'];
								await this.plugin.ensurePeriodicReviewJob();
								await this.plugin.saveState();
								this.renderSettings();
							})();
						}));

				const cadence = this.plugin.settings.periodicReviewCadence || 'daily';

				if (cadence === 'daily' || cadence === 'weekly' || cadence === 'every-n-days') {
					new Setting(containerEl)
						.setName('Execution time (24h hh:mm)')
						.setDesc('Local 24-hour time when the review runs (for example, 22:00 or 09:30).')
						.addText(text => text.setValue(this.plugin.settings.reviewTime).onChange(value => {
							void (async () => {
								if (/^([01]?\d|2[0-3]):[0-5]\d$/.test(value.trim())) {
									this.plugin.settings.reviewTime = value.trim();
									await this.plugin.ensurePeriodicReviewJob();
									await this.plugin.saveState();
								}
							})();
						}));
				}

				if (cadence === 'every-n-days') {
					new Setting(containerEl)
						.setName('Interval in days')
						.setDesc('Run the review once every n days (for example, 2 for every other day, 3 for every 3 days).')
						.addText(text => text
							.setValue(String(this.plugin.settings.periodicReviewEveryDays || 2))
							.onChange(value => {
								void (async () => {
									const n = parseInt(value.trim(), 10);
									if (Number.isInteger(n) && n >= 1) {
										this.plugin.settings.periodicReviewEveryDays = n;
										await this.plugin.ensurePeriodicReviewJob();
										await this.plugin.saveState();
									}
								})();
							}));
				}

				if (cadence === 'hourly') {
					new Setting(containerEl)
						.setName('Interval in hours')
						.setDesc('Run the review every n hours (for example, 6 for every 6 hours, 12 for twice a day).')
						.addText(text => text
							.setValue(String(this.plugin.settings.periodicReviewHours || 12))
							.onChange(value => {
								void (async () => {
									const n = parseInt(value.trim(), 10);
									if (Number.isInteger(n) && n >= 1) {
										this.plugin.settings.periodicReviewHours = n;
										await this.plugin.ensurePeriodicReviewJob();
										await this.plugin.saveState();
									}
								})();
							}));
				}

				if (cadence === 'weekly') {
					const daysContainer = new Setting(containerEl)
						.setName('Days of the week')
						.setDesc('Select the days on which the review should run. At least one day stays selected.');
					daysContainer.controlEl.addClass('ai-scheduler-day-toggles');

					const dayLabels = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
					const dayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
					const selectedDays = new Set(this.plugin.settings.periodicReviewDays || [1]);

					dayLabels.forEach((label, idx) => {
						// Visible day name next to each toggle (they are otherwise indistinguishable).
						daysContainer.controlEl.createSpan({ cls: 'ai-scheduler-day-toggle-label', text: label });
						daysContainer.addToggle(toggle => {
							toggle.toggleEl.setAttribute('aria-label', `Run review on ${dayNames[idx]}`);
							toggle
								.setTooltip(dayNames[idx])
								.setValue(selectedDays.has(idx))
								.onChange(checked => {
									void (async () => {
										if (checked) {
											selectedDays.add(idx);
										} else if (selectedDays.size === 1 && selectedDays.has(idx)) {
											// Keep at least one day: switch this toggle back on.
											toggle.setValue(true);
											new Notice('Select at least one day for the weekly review.');
											return;
										} else {
											selectedDays.delete(idx);
										}
										this.plugin.settings.periodicReviewDays = Array.from(selectedDays).sort((a, b) => a - b);
										await this.plugin.ensurePeriodicReviewJob();
										await this.plugin.saveState();
									})();
								});
						});
					});
				}

				new Setting(containerEl)
					.setName('Review context')
					.setDesc('Files the periodic review may inspect through the active backend\'s vault tools.')
					.addDropdown(dropdown => dropdown
						.addOption('modified-today', 'Markdown files modified recently / today')
						.addOption('all-markdown', 'All Markdown files')
						.addOption('no-files', 'No automatic files')
						.setValue(this.plugin.settings.reviewContextMode)
						.onChange(value => {
							void (async () => {
								this.plugin.settings.reviewContextMode = value as typeof this.plugin.settings.reviewContextMode;
								await this.plugin.saveState();
							})();
						}));

				const defaultReviewFolder = `${this.plugin.getDefaultOutputFolder()}/Periodic Reviews`;
				new Setting(containerEl)
					.setName('Periodic review folder')
					.setDesc(`Vault folder where periodic review summaries are saved. Defaults to "${defaultReviewFolder}". Each review creates a timestamped Markdown file (e.g. YYYY-MM-DD-HHmmss.md) so past summaries are permanently preserved.`)
					.addText(text => withFolderSuggest(this.app, text)
						.setPlaceholder(defaultReviewFolder)
						.setValue(this.plugin.settings.reportFolder)
						.onChange(value => {
							void (async () => {
								this.plugin.settings.reportFolder = value.trim();
								await this.plugin.saveState();
							})();
						}));

				new Setting(containerEl)
					.setName('Run periodic review now')
					.setDesc('Manually trigger the full periodic review routine immediately without waiting for the scheduled time.')
					.addButton(button => button.setButtonText('Run review now').onClick(() => {
						void this.plugin.startReviewRun(true, 'periodic');
					}));
			}
		}

	}

	/** Updates, help and about. */
	private renderAbout(containerEl: HTMLElement): void {
		new Setting(containerEl).setName('Updates & release notes').setHeading();
		new Setting(containerEl)
			.setName('Show changelog after updates')
			.setDesc('Automatically open the what\'s new dialog when AI Scheduler is updated.')
			.addToggle(toggle => toggle.setValue(this.plugin.settings.showChangelogOnUpdate).onChange(value => {
				void (async () => {
					this.plugin.settings.showChangelogOnUpdate = value;
					await this.plugin.saveState();
				})();
			}));

		new Setting(containerEl)
			.setName('View changelog')
			.setDesc('Browse recent changes and complete release history starting from v2.0.0.')
			.addButton(button => button.setButtonText('View what\'s new').onClick(() => {
				new ChangelogModal(this.app, this.plugin).open();
			}));

		// -------------------------------------------------------------------------
		// Section 6: Help & Community
		// -------------------------------------------------------------------------
		new Setting(containerEl).setName('Help & community').setHeading();
		new Setting(containerEl)
			.setName('Getting started guide')
			.setDesc('Step-by-step setup: install an AI backend plugin, set up its providers and models, then connect AI Scheduler. Opens the guide note, creating it if needed.')
			.addButton(button => button.setButtonText('Open guide').onClick(() => {
				void this.plugin.openGettingStarted().catch(error => new Notice(`Could not open the guide: ${errorText(error)}`, 8000));
			}));
		new Setting(containerEl)
			.setName('Facing a problem?')
			.setDesc('Found a bug or have a suggestion? Create an issue on GitHub to get help from the community.')
			.addButton(button => button.setButtonText('Report an issue').onClick(() => {
				window.open('https://github.com/racstan/obsidian-ai-scheduler/issues', '_blank');
			}));

		// -------------------------------------------------------------------------
		// Section 7: About
		// -------------------------------------------------------------------------
		new Setting(containerEl).setName('About').setHeading();

		const aboutCard = containerEl.createDiv({ cls: 'ai-scheduler-about-card' });
		const aboutHeader = aboutCard.createDiv({ cls: 'ai-scheduler-about-header' });
		aboutHeader.createDiv({ text: 'AI Scheduler for Obsidian', cls: 'ai-scheduler-about-title' });
		aboutHeader.createSpan({ text: `v${this.plugin.manifest.version}`, cls: 'ai-scheduler-version-badge is-latest' });

		aboutCard.createEl('p', {
			text: 'The autonomous background scheduling and proactive intelligence engine for Obsidian. Turn your vault into an active thinking partner that plans, reviews, executes, and synthesizes your knowledge in the background.',
			cls: 'ai-scheduler-about-desc',
		});

		const metaRow = aboutCard.createDiv({ cls: 'ai-scheduler-about-meta' });
		const authorEl = metaRow.createSpan({ text: 'Author: ' });
		const authorLink = authorEl.createEl('a', { text: '@racstan', href: 'https://github.com/racstan' });
		authorLink.target = '_blank';
		metaRow.createSpan({ text: ' · ' });
		metaRow.createSpan({ text: 'License: PolyForm Noncommercial 1.0.0' });
		metaRow.createSpan({ text: ' · ' });
		const ghLink = metaRow.createEl('a', { text: 'GitHub repository', href: 'https://github.com/racstan/obsidian-ai-scheduler' });
		ghLink.target = '_blank';

		new Setting(containerEl)
			.setName('Documentation & source code')
			.setDesc('Read the setup guide or contribute on GitHub.')
			.addButton(button => button.setButtonText('View on GitHub').onClick(() => {
				window.open('https://github.com/racstan/obsidian-ai-scheduler', '_blank');
			}));

		new Setting(containerEl).setName('Support the project').setHeading();
		new Setting(containerEl)
			.setName('Star on GitHub')
			.setDesc('A star helps other Obsidian users find AI Scheduler. It takes a second and costs nothing.')
			.addButton(button => button.setButtonText('⭐ Star on GitHub').onClick(() => {
				window.open('https://github.com/racstan/obsidian-ai-scheduler', '_blank');
			}));
		new Setting(containerEl)
			.setName('Buy me a coffee')
			.setDesc('AI Scheduler is free. If it saves you time, you can support its development.')
			.addButton(button => button.setButtonText('☕ Buy me a coffee').setCta().onClick(() => {
				window.open('https://buymeacoffee.com/rachitasthana', '_blank');
			}));
	}
}
