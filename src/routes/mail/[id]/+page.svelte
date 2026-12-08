<script lang="ts">
	import AnalysisBadges from '$lib/components/AnalysisBadges.svelte';
	import AnalysisControls from '$lib/components/AnalysisControls.svelte';
	import { beforeNavigate, goto, invalidate, invalidateAll } from '$app/navigation';
	import { untrack } from 'svelte';
	import { tooltip } from '$lib/actions/tooltip';
	import { requireOk, requestError } from '$lib/utils/request';
	import Icon from '$lib/components/Icon.svelte';
	import RichTextEditor from '$lib/components/RichTextEditor.svelte';
	import AttachmentPicker from '$lib/components/AttachmentPicker.svelte';
	import RecipientField from '$lib/components/RecipientField.svelte';
	import ThreadMessage from '$lib/components/ThreadMessage.svelte';
	import SnoozeMenu from '$lib/components/SnoozeMenu.svelte';
	import LabelPicker from '$lib/components/LabelPicker.svelte';
	import SignaturePreview from '$lib/components/SignaturePreview.svelte';
	import SignaturePicker from '$lib/components/SignaturePicker.svelte';
	import { queueMailSend } from '$lib/pending-send';
	import { guardAccountChange } from '$lib/account-client';
	import { isMod, isTypingTarget } from '$lib/shortcuts';
	import { showUndo } from '$lib/undo';
	import { formatSnoozeUntil } from '$lib/snooze';
	import { compileSignature, parseSignatureConfig, resolveSignatureBody } from '$lib/email-signature';
	import { htmlToPlainText, isHtmlEmpty } from '$lib/utils/html';
	import { buildReplyRecipients, recipientProblem, type ReplyRecipientMode } from '$lib/utils/recipients';
	import { page } from '$app/stores';
	import type { OutboundAttachmentInput } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let replyHtml = $state('');
	let replyAttachments = $state<OutboundAttachmentInput[]>([]);
	let replyOpen = $state(false);
	let replyMode = $state<ReplyRecipientMode>('reply');
	let replyTo = $state('');
	let replyCc = $state('');
	let replyBcc = $state('');
	let sending = $state(false);
	let actionBusy = $state(false);
	let attachmentBusy = $state(false);
	let picker = $state<{ addFiles: (files: File[]) => Promise<void> } | null>(null);
	let error = $state('');
	let showReplyCopies = $state(false);

	// Unsent replies autosave to Drafts, linked to this conversation, and come back here.
	let replyDraftId = $state<string | null>(null);
	let replySaving = $state(false);
	let replySavedAt = $state('');
	const replyPayload = $derived({ to: replyTo, cc: replyCc, bcc: replyBcc, html: replyHtml, attachments: replyAttachments });
	let lastSavedReply = $state.raw<typeof replyPayload | null>(null);
	let failedReply = $state.raw<typeof replyPayload | null>(null);
	const replyHasContent = $derived(!isHtmlEmpty(replyHtml) || replyAttachments.length > 0);
	const replyDirty = $derived(replyOpen && replyPayload !== lastSavedReply && (replyHasContent || Boolean(replyDraftId)));

	let restoredFor = '';
	$effect(() => {
		const threadId = data.threadId;
		if (restoredFor === threadId) return;
		restoredFor = threadId;
		untrack(() => {
			const saved = data.replyDraft;
			replyDraftId = saved?.id ?? null;
			replySavedAt = '';
			if (!saved) { replyOpen = false; replyHtml = ''; replyAttachments = []; replyTo = ''; replyCc = ''; replyBcc = ''; lastSavedReply = null; return; }
			replyTo = saved.to; replyCc = saved.cc; replyBcc = saved.bcc; replyHtml = saved.html; replyAttachments = saved.attachments;
			showReplyCopies = Boolean(saved.cc || saved.bcc);
			replyOpen = true;
			lastSavedReply = replyPayload;
		});
	});

	$effect(() => {
		void replyPayload;
		if (!replyDirty || replySaving || sending || attachmentBusy || failedReply === replyPayload) return;
		const timer = setTimeout(() => void saveReplyDraft(), 1500);
		return () => clearTimeout(timer);
	});

	async function saveReplyDraft(): Promise<boolean> {
		if (replySaving || sending || attachmentBusy || !latest) return false;
		if (!replyDirty) return true;
		const payload = replyPayload;
		replySaving = true;
		try {
			const res = await fetch('/api/drafts', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					id: replyDraftId ?? undefined,
					fromAddressId: data.addresses.find((address) => address.address === data.replyFrom)?.id,
					to: payload.to,
					cc: payload.cc,
					bcc: payload.bcc,
					subject: /^re:/i.test(data.subject) ? data.subject : `Re: ${data.subject}`,
					html: payload.html,
					text: isHtmlEmpty(payload.html) ? '' : htmlToPlainText(payload.html),
					attachments: lastSavedReply?.attachments === payload.attachments ? undefined : payload.attachments,
					replyToEmailId: latest.id
				})
			});
			const body = await res.json();
			if (typeof body.id === 'string') replyDraftId = body.id;
			if (!res.ok) throw new Error(body.error ?? 'Could not save your reply as a draft.');
			lastSavedReply = payload;
			failedReply = null;
			replySavedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			return true;
		} catch (cause) {
			failedReply = payload;
			error = cause instanceof Error && cause.message !== 'Failed to fetch' ? cause.message : 'Could not save your reply. Check your connection and try again.';
			return false;
		} finally {
			replySaving = false;
		}
	}

	async function discardReply() {
		if (replyDraftId || replyHasContent) {
			if (!confirm('Discard this reply?')) return;
		}
		if (replyDraftId) {
			const response = await fetch(`/api/drafts/${replyDraftId}`, { method: 'DELETE' });
			if (!response.ok) { error = 'Could not discard this reply. Please try again.'; return; }
		}
		replyDraftId = null;
		replyHtml = ''; replyAttachments = []; replyCc = ''; replyBcc = '';
		replyOpen = false;
		lastSavedReply = replyPayload;
		replySavedAt = '';
	}

	beforeNavigate((navigation) => {
		if ((!replyDirty && !attachmentBusy) || sending || !navigation.to) return;
		navigation.cancel();
		if (attachmentBusy) { error = 'Wait for your attachments to finish loading.'; return; }
		const destination = navigation.to.url;
		void saveReplyDraft().then((saved) => {
			if (!saved) return;
			if (destination.origin !== window.location.origin) window.location.href = destination.href;
			else void goto(destination);
		});
	});

	$effect(() => guardAccountChange(async () => {
		if (sending || attachmentBusy) throw new Error('Wait for your reply to finish before switching accounts.');
		if (replyDirty && !(await saveReplyDraft())) throw new Error('Your reply could not be saved. Please try again before switching accounts.');
	}));
	let snoozeOpen = $state(false);
	let selectedSignatureId = $state('');

	let older = $state<{threadId:string;messages:PageData['messages'];hasOlder:boolean}|null>(null);
	let loadingOlder=$state(false);
	const messages = $derived([...new Map([...data.messages,...(older?.threadId===data.threadId?older.messages:[])].map(message=>[message.id,message])).values()]);
	const hasOlder=$derived(older?.threadId===data.threadId?older.hasOlder:data.hasOlder);
	async function loadOlder() {
		loadingOlder=true;
		try {
			const response=await fetch(`/api/mail/${data.focusId}?before=${encodeURIComponent(messages.at(-1)!.id)}`);
			await requireOk(response);
			const page=await response.json();
			older={threadId:data.threadId,messages:[...(older?.threadId===data.threadId?older.messages:[]),...page.messages.toReversed()],hasOlder:page.hasOlder};
		} catch(cause) {error=requestError(cause);} finally {loadingOlder=false;}
	}
	const latest = $derived(messages[0]);
	const replyAddress = $derived(
		data.addresses.find((address) => address.address === data.replyFrom) ?? null
	);
	const storedReplySignature = $derived(
		resolveSignatureBody({
			signatures: data.signatures,
			selectedId: selectedSignatureId,
			mailboxSignatureId: replyAddress?.signature_id,
			mailboxBody: replyAddress?.signature
		})
	);
	const compiledReplySignature = $derived(
		compileSignature(parseSignatureConfig(storedReplySignature), $page.url.origin)
	);
	const starred = $derived(messages.some((message) => message.is_starred));
	const pinned = $derived(messages.some((message) => message.is_pinned));

	const returnTo = $derived($page.url.searchParams.get('return'));
	const backHref = $derived(
		returnTo && /^\/(?:inbox|starred|sent|later|all|spam|trash)(?:\?|$)/.test(returnTo) ? returnTo : data.trashed ? '/trash' : data.spam ? '/spam' : data.archived ? '/all' : data.snoozedUntil ? '/later' : latest?.direction === 'outbound' ? '/sent' : '/inbox'
	);

	/**
	 * Which messages are open: the newest one, whichever message was linked to,
	 * and anything the reader clicks.
	 */
	let expansion = $state<{ threadId: string; values: Map<string, boolean> }>({ threadId: '', values: new Map() });
	const opened = $derived(new Set(messages.filter((message) =>
		expansion.threadId === data.threadId && expansion.values.has(message.id)
			? expansion.values.get(message.id)
			: message.id === latest?.id || message.id === data.focusId
	).map((message) => message.id)));

	function toggleMessage(id: string) {
		const values = expansion.threadId === data.threadId ? new Map(expansion.values) : new Map<string, boolean>();
		values.set(id, !opened.has(id));
		expansion = { threadId: data.threadId, values };
	}

	function expandAll() {
		expansion = { threadId: data.threadId, values: new Map(messages.map((message) => [message.id, true])) };
	}

	const collapsedCount = $derived(messages.filter((message) => !opened.has(message.id)).length);

	/** Keep the reader in place when a server action fails. */
	async function act(operation: () => Promise<void>) {
		if (actionBusy) return;
		actionBusy = true;
		error = '';
		try { await operation(); }
		catch (cause) { error = requestError(cause); }
		finally { actionBusy = false; }
	}

	async function patch(id: string, body: Record<string, unknown>) {
		const response = await fetch(`/api/mail/${id}`, {
			method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
		});
		await requireOk(response);
	}

	/**
	 * Opening a conversation marks it read. This lives here, not in the load,
	 * so hovering a link (which preloads the load) never changes read state.
	 * Keyed on a primitive so refreshing the layout counts doesn't refire it.
	 */
	const unreadFocus = $derived(data.unread ? data.focusId : null);
	let markingRead: Promise<unknown> = Promise.resolve();
	$effect(() => {
		const id = unreadFocus;
		if (!id) return;
		markingRead = untrack(() => patch(id, { isRead: true })).then(
			() => invalidate('app:mailbox-counts'),
			() => undefined
		);
	});

	function toggleStar() {
		return act(async () => { if (!latest) return; await patch(latest.id, { isStarred: !starred }); await invalidateAll(); });
	}
	function togglePin() {
		return act(async () => { if (!latest) return; await patch(latest.id, { isPinned: !pinned }); await invalidateAll(); });
	}
	function forwardLatest() { if (latest) void goto(`/compose?forward=${latest.id}`); }
	function markUnread() {
		return act(async () => { if (!latest) return; await markingRead; await patch(latest.id, { isRead: false }); await goto(backHref, { invalidateAll: true }); });
	}
	function trash() {
		return act(async () => {
			const id = latest?.id; if (!id) return;
			const dest = backHref;
			await patch(id, { trashed: true });
			showUndo('Moved to trash', async () => { await patch(id, { trashed: false }); await invalidateAll(); });
			await goto(dest);
		});
	}
	function trashCodeEmail(id: string) {
		return act(async () => {
			if (sending || attachmentBusy || !isHtmlEmpty(replyHtml) || replyAttachments.length) {
				throw new Error('Send or clear your unfinished reply before trashing this code email.');
			}
			await patch(id, { trashed: true, messageOnly: true });
			showUndo('Code email moved to trash', async () => {
				await patch(id, { trashed: false, messageOnly: true });
				await invalidateAll();
			});
			const remaining = messages.find((message) => message.id !== id && !message.deleted_at);
			const destination = remaining ? `/mail/${remaining.id}?return=${encodeURIComponent(backHref)}` : backHref;
			await goto(destination, { invalidateAll: true });
		});
	}
	function archive() {
		return act(async () => {
			const id = latest?.id; if (!id) return;
			const wasArchived = data.archived;
			await patch(id, { isArchived: true });
			showUndo('Archived. You can find it in All mail.', async () => { await patch(id, { isArchived: wasArchived }); await invalidateAll(); });
			await goto(backHref);
		});
	}
	function moveInbox() {
		return act(async () => {
			if (!latest) return;
			await patch(latest.id, { isArchived: false, isSpam: false, trashed: false, snoozedUntil: null });
			await goto('/inbox');
		});
	}
	function toggleSpam() {
		return act(async () => {
			const id = latest?.id; if (!id) return;
			const wasSpam = data.spam;
			await patch(id, { isSpam: !wasSpam });
			showUndo(wasSpam ? 'Marked as not spam' : 'Moved to spam', async () => { await patch(id, { isSpam: wasSpam }); await invalidateAll(); });
			await goto(backHref);
		});
	}
	function restore() {
		return act(async () => { if (!latest) return; await patch(latest.id, { trashed: false }); await goto(data.spam ? '/spam' : data.archived ? '/all' : latest.direction === 'outbound' ? '/sent' : '/inbox'); });
	}
	function destroy() {
		return act(async () => {
			if (!latest) return;
			await requireOk(await fetch(`/api/mail/${latest.id}`, { method: 'DELETE' }));
			await goto('/trash');
		});
	}
	function snooze(until: string) {
		return act(async () => {
			const id = latest?.id; if (!id) return;
			snoozeOpen = false;
			await patch(id, { snoozedUntil: until });
			showUndo(`Snoozed until ${formatSnoozeUntil(until)}`, async () => { await patch(id, { snoozedUntil: null }); await invalidateAll(); });
			await goto('/inbox');
		});
	}
	function unsnooze() {
		return act(async () => {
			const id = latest?.id; const until = data.snoozedUntil; if (!id) return;
			await patch(id, { snoozedUntil: null });
			showUndo('Moved to inbox', async () => { if (until) await patch(id, { snoozedUntil: until }); await invalidateAll(); });
			await goto('/inbox');
		});
	}

	function seedReply(mode: ReplyRecipientMode) {
		if (!latest || sending) return;
		const recipients = buildReplyRecipients({
			direction: latest.direction,
			from: latest.from_addr,
			to: latest.to_addr,
			cc: latest.cc_addr,
			self: data.replyFrom,
			mode
		});
		replyMode = mode;
		replyTo = recipients.to;
		replyCc = recipients.cc;
		replyBcc = '';
		showReplyCopies = Boolean(recipients.cc);
		replyOpen = true;
	}

	/** Replies continue from the newest message, so the chain stays intact. */
	function sendReply(event: SubmitEvent) {
		event.preventDefault();
		queueReply();
	}

	function queueReply() {
		if (!latest || (isHtmlEmpty(replyHtml) && replyAttachments.length === 0) || sending || attachmentBusy) return;
		const problem = recipientProblem({ to: replyTo, cc: replyCc, bcc: replyBcc });
		if (problem) {
			error = problem;
			return;
		}
		const id = latest.id;
		const html = replyHtml;
		const attachments = replyAttachments;
		const to = replyTo;
		const cc = replyCc;
		const bcc = replyBcc;
		const signatureId = selectedSignatureId;
		const draftId = replyDraftId ?? undefined;
		const sendId = crypto.randomUUID();
		sending = true;
		error = '';
		queueMailSend({
			send: async () => {
				const res = await fetch(`/api/mail/${id}`, {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify({
						to,
						cc: cc.trim() || undefined,
						bcc: bcc.trim() || undefined,
						html,
						text: htmlToPlainText(html),
						attachments,
						signatureId: data.signatures.length ? signatureId || null : undefined,
						includeSignature: Boolean(signatureId),
						draftId,
						sendId
					})
				});
				const body = await res.json();
				if (!res.ok) throw new Error(body.error ?? 'Your reply could not be sent. Please try again.');
				replyDraftId = null;
				replyHtml = '';
				replyAttachments = [];
				replyCc = '';
				replyBcc = '';
				replyOpen = false;
				lastSavedReply = replyPayload;
				replySavedAt = '';
				sending = false;
				await invalidateAll();
				return typeof body.warning === 'string' ? body.warning : undefined;
			},
			undo: () => {
				sending = false;
			},
			onError: (message) => {
				error = message;
				sending = false;
			}
		});
	}

	function onThreadKeydown(event: KeyboardEvent) {
		if (document.querySelector('[data-overlay], dialog[open]') || event.defaultPrevented) return;
		if (isMod(event) && event.key === 'Enter') {
			event.preventDefault();
			if (replyOpen) queueReply();
			return;
		}
		if (isTypingTarget(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
		if (event.key === 'r') {
			event.preventDefault();
			seedReply('reply');
			return;
		}
		if (event.key === 'a') {
			event.preventDefault();
			seedReply('replyAll');
			return;
		}
		if (event.key === 'e' && !data.trashed) {
			event.preventDefault();
			if (!data.spam) void archive();
			return;
		}
		if (event.key === '#' && !data.trashed) {
			event.preventDefault();
			void trash();
			return;
		}
		if (event.key === 's') {
			event.preventDefault();
			void toggleStar();
			return;
		}
		if (event.key === 'p') {
			event.preventDefault();
			void togglePin();
			return;
		}
		if (event.key === 'f') {
			event.preventDefault();
			forwardLatest();
			return;
		}
		if (event.key === 'u') {
			event.preventDefault();
			void markUnread();
			return;
		}
		if (event.key === 'b' && !data.trashed) {
			event.preventDefault();
			if (data.snoozedUntil) void unsnooze();
			else snoozeOpen = !snoozeOpen;
		}
	}
</script>

<svelte:window onkeydown={onThreadKeydown} onbeforeunload={(event) => { if (replyDirty && !sending) event.preventDefault(); }} />

<svelte:head>
	<title>{data.subject} — Mail</title>
</svelte:head>

<div class="mail-page">
	<header class="mail-toolbar">
		<a href={backHref} class="btn-ghost" aria-label="Back" use:tooltip={'Back'}>
			<Icon name="arrow-left-line" size={18} />
		</a>

		<div class="toolbar-actions" aria-busy={actionBusy}>
			<LabelPicker labels={data.labels} ids={latest ? [latest.id] : []} existing={[data.threadLabels]} disabled={actionBusy} />
			{#if data.archived || data.spam}
				<button type="button" class="icon-btn" aria-label="Move to inbox" use:tooltip={'Move to inbox'} onclick={moveInbox}><Icon name="inbox-line" size={18} /></button>
			{/if}
			{#if !data.trashed && !data.spam}
				<button type="button" class="icon-btn" aria-label="Archive" use:tooltip={'Archive (e)'} onclick={archive}><Icon name="archive-line" size={18} /></button>
			{/if}
			{#if !data.trashed}
				<button type="button" class="icon-btn" aria-label={data.spam ? 'Not spam' : 'Mark as spam'} use:tooltip={data.spam ? 'Not spam' : 'Mark as spam'} onclick={toggleSpam}><Icon name="spam-2-line" size={18} /></button>
			{/if}
			<button
				type="button"
				class="icon-btn"
				class:starred
				aria-label={starred ? 'Remove star' : 'Add star'}
				use:tooltip={starred ? 'Remove star (s)' : 'Add star (s)'}
				onclick={toggleStar}
			>
				<Icon name={starred ? 'star-fill' : 'star-line'} size={16} />
			</button>
			<button
				type="button"
				class="icon-btn"
				class:pinned
				aria-label={pinned ? 'Unpin' : 'Pin to top'}
				use:tooltip={pinned ? 'Unpin (p)' : 'Pin to top (p)'}
				onclick={togglePin}
			>
				<Icon name={pinned ? 'pushpin-2-fill' : 'pushpin-2-line'} size={16} />
			</button>
			<button
				type="button"
				class="icon-btn"
				aria-label="Forward"
				use:tooltip={'Forward (f)'}
				onclick={forwardLatest}
			>
				<Icon name="share-forward-line" size={16} />
			</button>

			{#if data.trashed}
				<button type="button" class="icon-btn" aria-label="Restore" use:tooltip={'Restore'} onclick={restore}>
					<Icon name="arrow-go-back-line" size={16} />
				</button>
				<button
					type="button"
					class="icon-btn danger"
					aria-label="Delete permanently"
					use:tooltip={'Delete permanently'}
					onclick={destroy}
				>
					<Icon name="delete-bin-2-line" size={16} />
				</button>
			{:else}
				<button type="button" class="icon-btn" aria-label="Mark as unread" use:tooltip={'Mark as unread (u)'} onclick={markUnread}>
					<Icon name="mail-line" size={16} />
				</button>
				{#if data.snoozedUntil}
					<button type="button" class="icon-btn" aria-label="Move to inbox" use:tooltip={'Move to inbox (b)'} onclick={unsnooze}>
						<Icon name="inbox-line" size={16} />
					</button>
				{:else}
					<div class="snooze-wrap">
						<button
							type="button"
							class="icon-btn"
							aria-label="Snooze"
							use:tooltip={'Snooze (b)'}
							aria-expanded={snoozeOpen}
							onclick={() => (snoozeOpen = !snoozeOpen)}
						>
							<Icon name="time-line" size={16} />
						</button>
						{#if snoozeOpen}
							<button
								type="button"
								class="backdrop"
								aria-label="Close snooze"
								onclick={() => (snoozeOpen = false)}
							></button>
							<SnoozeMenu onPick={snooze} onClose={() => (snoozeOpen = false)} />
						{/if}
					</div>
				{/if}
				<button type="button" class="icon-btn" aria-label="Move to trash" use:tooltip={'Move to trash (#)'} onclick={trash}>
					<Icon name="delete-bin-line" size={16} />
				</button>
			{/if}

			<div class="reply-buttons">
				<button type="button" class="btn-ghost" onclick={() => seedReply('reply')}>
					<Icon name="reply-line" size={16} />
					Reply
				</button>
				<button type="button" class="btn-ghost" onclick={() => seedReply('replyAll')}>
					<Icon name="reply-all-line" size={16} />
					Reply all
				</button>
			</div>
		</div>
	</header>

	<div class="mail-reading">
		{#if error}<p class="reply-status" role="alert">{error}</p>{/if}
		<div class="subject-row">
			<h1>{data.subject}</h1>
			{#if messages.length > 1}
				<span class="thread-count">{messages.length}{hasOlder ? '+' : ''} messages</span>
			{/if}
		</div>

		{#if replyOpen}
			<form class="reply-section" novalidate onsubmit={sendReply}>
				<div class="reply-fields">
					<div class="field-row">
						<span class="field-label">To</span>
						<RecipientField id="reply-to" label="To" bind:value={replyTo} required placeholder="Add recipients" disabled={sending} />
					</div>
					{#if showReplyCopies}
						<div class="field-row">
							<span class="field-label">Cc</span>
							<RecipientField id="reply-cc" label="Cc" bind:value={replyCc} placeholder="People who should see this" disabled={sending} />
						</div>
						<div class="field-row">
							<span class="field-label">Bcc</span>
							<RecipientField id="reply-bcc" label="Bcc" bind:value={replyBcc} placeholder="Hidden copies" disabled={sending} />
						</div>
					{:else}
						<button type="button" class="text-link copies-toggle" onclick={() => (showReplyCopies = true)}>Add Cc/Bcc</button>
					{/if}
				</div>
				{#if data.replyFrom}
					<p class="reply-from">
						From
						<strong>
							{#if data.replyFromName}{data.replyFromName} · {/if}{data.replyFrom}
						</strong>
					</p>
				{/if}

				<RichTextEditor bind:html={replyHtml} embedded minHeight={160} placeholder="Reply…" disabled={sending} onFiles={(files) => picker?.addFiles(files)} />

				{#if selectedSignatureId && compiledReplySignature.html}
					<div class="signature-preview">
						<SignaturePreview html={compiledReplySignature.html} />
					</div>
				{/if}

				<div class="reply-footer">
					<AttachmentPicker bind:this={picker} bind:attachments={replyAttachments} bind:busy={attachmentBusy} disabled={sending} />
					<div class="reply-actions">
						{#if data.signatures.length > 0}
							<SignaturePicker
								bind:value={selectedSignatureId}
								signatures={data.signatures}
								noneLabel="No signature"
								compact
								disabled={sending}
							/>
						{/if}
						<span class="reply-saved" role="status">{replySaving ? 'Saving…' : replySavedAt ? `Draft saved ${replySavedAt}` : replyDraftId && !replyDirty ? 'Draft saved' : ''}</span>
						<button type="button" class="btn-ghost" disabled={sending} onclick={discardReply}>
							Discard
						</button>
						<button type="submit" class="btn-primary" disabled={sending || attachmentBusy || (isHtmlEmpty(replyHtml) && replyAttachments.length === 0)}>
							<Icon name="send-plane-2-fill" size={16} />
							{sending ? 'Sending…' : 'Send'}
						</button>
					</div>
				</div>

			</form>
		{/if}

		<div class="thread">
			{#each messages as message (message.id)}
				{#if message.analysis}
					<div class="message-analysis">
						<AnalysisBadges analysis={message.analysis} />
						{#if message.analysis.phishing}<p>Possible phishing: verify the sender and link destination through a trusted channel before sharing credentials or sending money.</p>{/if}
						<details><summary>Review analysis</summary><AnalysisControls analysis={message.analysis} categoryId={message.id} /></details>
					</div>
				{/if}
				<ThreadMessage
					{message}
					expanded={opened.has(message.id)}
					onToggle={() => toggleMessage(message.id)}
					onTrashCode={!message.deleted_at ? () => trashCodeEmail(message.id) : undefined}
					{actionBusy}
					attachmentsMissing={data.attachmentsMissing.includes(message.id)}
				/>
			{/each}
		</div>

		{#if hasOlder}<button type="button" class="expand-all" disabled={loadingOlder} onclick={loadOlder}>{loadingOlder ? 'Loading…' : 'Load older messages'}</button>{/if}

		{#if !replyOpen}
			<button type="button" class="reply-prompt" onclick={() => seedReply('reply')}>
				<Icon name="reply-line" size={15} />Reply
			</button>
		{/if}

		{#if collapsedCount > 0}
			<button type="button" class="expand-all" onclick={expandAll}>
				Expand all {messages.length}{hasOlder ? '+' : ''} messages
			</button>
		{/if}
	</div>
</div>

<style>
	.message-analysis { margin:0.7rem 0; padding:0.7rem; border:1px solid var(--color-line); border-radius:8px; }
	.message-analysis p { font-size:0.875rem; line-height:1.6; }
	.message-analysis summary { padding:0.5rem 0; font-size:0.8125rem; cursor:pointer; }

	.toolbar-actions[aria-busy="true"] { opacity: 0.6; }
	.mail-page {
		display: flex;
		flex-direction: column;
		min-height: 100%;
		overflow: auto;
		background: var(--color-surface);
	}

	.mail-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.5rem;
		position: sticky;
		top: 0;
		z-index: 2;
		padding: 0.75rem 1.25rem;
		background: var(--color-surface);
		box-shadow: inset 0 -1px 0 var(--color-line);
	}

	.mail-reading {
		flex: 1;
		min-width: 0;
		width: 100%; max-width: 62rem; margin: 0 auto; padding: 2rem 2rem 3rem;
	}

	.toolbar-actions {
		display: flex;
		align-items: center;
		flex-wrap: wrap;
		gap: 0.375rem;
	}

	/* Toolbar buttons: always-visible outline + fill, and a clear pressed state. */
	.mail-toolbar > .btn-ghost,
	.mail-toolbar :global(.icon-btn),
	.mail-toolbar :global(.trigger),
	.reply-buttons .btn-ghost {
		border: 1px solid color-mix(in srgb, var(--color-text) 24%, transparent);
		background: var(--color-surface-muted);
		color: var(--color-text);
		box-shadow: none;
		transition: background 0.12s, border-color 0.12s, color 0.12s, transform 0.08s;
	}

	.mail-toolbar > .btn-ghost:hover,
	.mail-toolbar :global(.icon-btn:hover),
	.mail-toolbar :global(.trigger:hover),
	.reply-buttons .btn-ghost:hover {
		background: var(--color-surface-hover);
		border-color: color-mix(in srgb, var(--color-text) 40%, transparent);
	}

	.mail-toolbar > .btn-ghost:active,
	.mail-toolbar :global(.icon-btn:active),
	.mail-toolbar :global(.trigger:active),
	.mail-toolbar :global(.icon-btn[aria-expanded='true']),
	.reply-buttons .btn-ghost:active {
		background: var(--color-accent-soft);
		border-color: var(--color-accent);
		color: var(--color-accent-text);
		transform: scale(0.95);
	}

	.mail-toolbar > .btn-ghost,
	.mail-toolbar :global(.icon-btn),
	.mail-toolbar :global(.trigger) {
		width: 2.25rem;
		height: 2.25rem;
		min-height: 0;
		padding: 0;
		border-radius: 9px;
	}

	.reply-buttons {
		display: flex;
		gap: 0.375rem;
	}

	.reply-buttons .btn-ghost {
		min-height: 2.25rem;
		padding: 0 0.75rem;
		white-space: nowrap;
	}

	.toolbar-actions :global(.icon-btn.starred) {
		color: var(--color-star);
	}

	.toolbar-actions :global(.icon-btn.pinned) {
		color: var(--color-accent);
	}

	.toolbar-actions :global(.icon-btn.danger:hover) {
		color: var(--color-danger);
	}

	.snooze-wrap {
		position: relative;
	}

	.backdrop {
		position: fixed;
		inset: 0;
		z-index: 20;
	}

	.mail-reading h1 {
		font-size: 1.7rem;
		font-weight: 600;
		letter-spacing: -0.02em;
		line-height: 1.35;
	}

	.subject-row {
		display: flex;
		align-items: baseline;
		justify-content: space-between;
		gap: 0.75rem;
		padding-bottom: 1rem;
		box-shadow: inset 0 -1px 0 var(--color-line);
	}

	.thread-count {
		flex-shrink: 0;
		font-size: 0.75rem;
		color: var(--color-muted);
		white-space: nowrap;
	}

	.expand-all {
		margin-top: 0.875rem;
		font-size: 0.75rem;
		color: var(--color-muted);
		text-decoration: underline;
	}

	.expand-all:hover {
		color: var(--color-text);
	}

	.reply-section {
		margin: 1.25rem 0 0.5rem;
	}

	.reply-fields {
		overflow: hidden;
		margin-bottom: 0.75rem;
		border-radius: 12px;
		background: var(--color-well);
		box-shadow: inset 0 0 0 1px var(--color-line);
	}

	.reply-from {
		margin: 0 0 0.75rem;
		font-size: 0.8125rem;
		color: var(--color-muted);
	}

	.reply-from strong {
		font-weight: 500;
		color: var(--color-text-secondary);
	}

	.signature-preview {
		margin-top: 0.75rem;
	}

	.reply-footer {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 1rem;
		margin-top: 0.75rem;
		flex-wrap: wrap;
	}

	.reply-saved { font-size: 0.75rem; color: var(--color-text-tertiary, var(--color-text-secondary)); margin-right: auto; }
	.copies-toggle { align-self: flex-start; font-size: 0.8125rem; color: var(--color-accent-text); padding: 0.25rem 0; }
	.copies-toggle:hover { text-decoration: underline; }
	.reply-actions {
		display: flex;
		gap: 0.5rem;
		margin-left: auto;
	}

	.reply-status {
		margin-top: 0.75rem;
		font-size: 0.875rem;
		color: var(--color-danger);
	}

	/* The closed reply prompt follows the messages, keeping new mail in view. */
	.reply-prompt {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		width: 100%;
		margin: 1.25rem 0 0.5rem;
		padding: 0.75rem 1rem;
		border-radius: 6px;
		font-size: 0.875rem;
		color: var(--color-text-secondary);
		box-shadow: inset 0 0 0 1px var(--color-line);
		transition: background 0.15s;
	}

	.reply-prompt:hover {
		background: var(--color-surface-muted);
	}

	@media (max-width: 900px) {
		.mail-page {
			min-height: 100dvh;
			height: 100%;
			overflow: auto;
		}

		/* Row 1: back + icon actions share the width evenly. Row 2: Reply / Reply all side by side. */
		.mail-toolbar {
			flex-wrap: wrap;
			padding: max(0.5rem, env(safe-area-inset-top)) 0.75rem 0.5rem;
			gap: 0.375rem;
		}

		.toolbar-actions { display: contents; }
		.mail-toolbar:has(.toolbar-actions[aria-busy="true"]) { opacity: 0.6; }

		.mail-toolbar > .btn-ghost,
		.mail-toolbar :global(.icon-btn),
		.mail-toolbar :global(.trigger),
		.snooze-wrap {
			flex: 1 1 0;
			min-width: 0;
			max-width: 2.75rem;
			width: auto;
		}

		.snooze-wrap :global(.icon-btn) { width: 100%; max-width: none; }

		.reply-buttons {
			order: 1;
			flex: 1 1 100%;
		}

		.reply-buttons .btn-ghost {
			flex: 1 1 0;
			min-width: 0;
		}

		.mail-reading {
			padding: 1rem 1rem calc(1.25rem + env(safe-area-inset-bottom));
		}

		.mail-reading h1 {
			font-size: 1.125rem;
		}

		.subject-row {
			flex-direction: column;
			align-items: flex-start;
			gap: 0.25rem;
		}

		.reply-footer {
			flex-direction: column;
			align-items: stretch;
		}

		.reply-actions {
			margin-left: 0;
			justify-content: flex-end;
		}

		.reply-prompt {
			min-height: 2.75rem;
		}
	}
</style>
