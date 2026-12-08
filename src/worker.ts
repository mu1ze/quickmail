import { consumeAnalysisQueue, reconcileAnalysisJobs, type AnalysisQueueMessage } from './lib/server/mail-analysis-jobs';
import type { ExecutionContext, ScheduledController, MessageBatch } from '@cloudflare/workers-types';
import {
	handleCloudflareInbound,
	type CloudflareInboundEnv,
	type CloudflareInboundMessage
} from './lib/server/cloudflare-inbound';
import { runWeeklyMailAutomations } from './lib/server/mail-automations';
import { trashExpiredVerificationEmails } from './lib/server/verification-cleanup';
import { runCalendarReminders, runDailyAgenda } from './lib/server/calendar-reminders';
import { refreshDueSubscriptions } from './lib/server/calendar-ics';
// Renamed from `_worker.js` by `scripts/wrap-cloudflare-worker.mjs` after `vite build`.
// @ts-ignore file and its declaration are created at build time
import sveltekit from '../.svelte-kit/cloudflare/_sveltekit.js';
import { log } from './lib/server/log';

type SvelteKitWorker = {
	fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> | Response;
};

const svelteApp = sveltekit as SvelteKitWorker;

/**
 * SvelteKit's generated Worker is fetch-only. This wrapper keeps HTTP on
 * SvelteKit and adds Cloudflare Email Service's `email()` handler plus the
 * scheduled code cleanup, analysis reconciliation, and weekly opened-mail cleanup.
 */
export default {
	fetch(request: Request, env: Env, ctx: ExecutionContext) {
		if (typeof svelteApp.fetch !== 'function') {
			throw new Error('SvelteKit worker export is missing fetch');
		}
		return svelteApp.fetch(request, env, ctx);
	},

	async email(message: CloudflareInboundMessage, env: Env, ctx: ExecutionContext) {
		if (env.EMAIL_PROVIDER?.trim().toLowerCase() !== 'cloudflare') {
			message.setReject('Cloudflare email provider is not enabled');
			return;
		}

		const inboundEnv: CloudflareInboundEnv = {
			DB: env.DB,
			SUBQ_API_KEY: env.SUBQ_API_KEY,
			MAIL_ANALYSIS_QUEUE: env.MAIL_ANALYSIS_QUEUE,
			ATTACHMENTS: env.ATTACHMENTS,
			VAPID_PUBLIC_KEY: env.VAPID_PUBLIC_KEY,
			VAPID_PRIVATE_KEY: env.VAPID_PRIVATE_KEY,
			VAPID_SUBJECT: env.VAPID_SUBJECT,
			PUBLIC_APP_URL: env.PUBLIC_APP_URL,
			waitUntil: (promise) => ctx.waitUntil(promise)
		};

		await handleCloudflareInbound(message, inboundEnv);
	},

	async queue(batch: MessageBatch<AnalysisQueueMessage>, env: Env) {
		await consumeAnalysisQueue(batch, env);
	},

	async scheduled(controller: ScheduledController, env: Env) {
		if (controller.cron === '* * * * *' || controller.cron === '*/5 * * * *') {
			try { await trashExpiredVerificationEmails(env.DB); }
			catch (error) { log.error('cron_failed', { job: 'verification_cleanup', cron: controller.cron }, error); }
			await runCalendarJobs(controller.scheduledTime, env);
			// Analysis reconciliation keeps its existing five-minute cadence.
			if (controller.cron === '* * * * *' && new Date(controller.scheduledTime).getUTCMinutes() % 5 !== 0) return;
		}
		const weekly = ['0 8 * * SUN', '0 8 * * 1'].includes(controller.cron);
		// The every-minute cron already reconciles at :00, so the weekly run skips it.
		if (!weekly) {
			try { await reconcileAnalysisJobs(env); }
			catch (error) { log.error('cron_failed', { job: 'analysis_reconcile', cron: controller.cron }, error); }
			return;
		}
		try { log.info('cron_done', { job: 'weekly_automations', result: await runWeeklyMailAutomations(env) }); }
		catch (error) { log.error('cron_failed', { job: 'weekly_automations', cron: controller.cron }, error); }
	}
};

/** Calendar reminders every minute; agenda mail every 15 minutes; subscriptions every 10. */
async function runCalendarJobs(scheduledTime: number, env: Env): Promise<void> {
	const minute = new Date(scheduledTime).getUTCMinutes();
	try { await runCalendarReminders(env, scheduledTime); }
	catch (error) { log.error('cron_failed', { job: 'calendar_reminders' }, error); }
	if (minute % 15 === 0) {
		try { await runDailyAgenda(env.DB, scheduledTime); }
		catch (error) { log.error('cron_failed', { job: 'daily_agenda' }, error); }
	}
	if (minute % 10 === 3) {
		try { await refreshDueSubscriptions(env.DB); }
		catch (error) { log.error('cron_failed', { job: 'calendar_subscriptions' }, error); }
	}
}
