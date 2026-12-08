<script lang="ts">
	import { untrack } from 'svelte';
	import { beforeNavigate, goto } from '$app/navigation';
	import Icon from '$lib/components/Icon.svelte';
	import RichTextEditor from '$lib/components/RichTextEditor.svelte';
	import AttachmentPicker from '$lib/components/AttachmentPicker.svelte';
	import RecipientField from '$lib/components/RecipientField.svelte';
	import SignaturePreview from '$lib/components/SignaturePreview.svelte';
	import SignaturePicker from '$lib/components/SignaturePicker.svelte';
	import { queueMailSend } from '$lib/pending-send';
	import { guardAccountChange } from '$lib/account-client';
	import { isMod } from '$lib/shortcuts';
	import {
		compileSignature,
		defaultComposeSignatureId,
		parseSignatureConfig,
		resolveSignatureBody
	} from '$lib/email-signature';
	import { htmlToPlainText, isHtmlEmpty } from '$lib/utils/html';
	import { recipientProblem } from '$lib/utils/recipients';
	import { page } from '$app/stores';
	import type { OutboundAttachmentInput } from '$lib/types';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	const addresses = $derived(data.addresses);
	const defaultAddressId = $derived(
		addresses.find((address) => address.is_default)?.id ?? addresses[0]?.id ?? ''
	);

	let chosenAddressId = $state(untrack(() => data.addresses.find((address) => address.address === data.draft?.from_addr)?.id ?? ''));
	const fromAddressId = $derived(chosenAddressId || defaultAddressId);

	const draft = untrack(() => data.draft);
	const forward = untrack(() => data.forward);

	const initialShowDetails = untrack(() =>
		Boolean(draft?.cc_addr || draft?.bcc_addr || data.addresses.length > 1)
	);

	let draftId = $state<string | null>(draft?.id ?? null);
	let to = $state(draft?.to_addr ?? '');
	let cc = $state(draft?.cc_addr ?? '');
	let bcc = $state(draft?.bcc_addr ?? '');
	let subject = $state(draft?.subject ?? forward?.subject ?? '');
	let html = $state(draft?.body_html ?? forward?.html ?? '');
	let attachments = $state<OutboundAttachmentInput[]>(untrack(() => data.attachments));
	let attachmentBusy = $state(false);
	let picker = $state<{ addFiles: (files: File[]) => Promise<void>; choose: () => void } | null>(null);
	let error = $state('');
	/** Only a failed draft save gets the "Retry saving" button. */
	let errorKind = $state<'save' | 'other'>('other');
	let sending = $state(false);
	let savingDraft = $state(false);
	let savedAt = $state('');
	let showDetails = $state(initialShowDetails);
	let showExtras = $state(false);

	// Fixed when the page opens: autosave must not rename the screen mid-typing.
	const pageTitle = draft ? 'Draft' : forward ? 'Forward' : 'New Message';

	const isEmpty = $derived(
		!to.trim() && !cc.trim() && !bcc.trim() && !subject.trim() && isHtmlEmpty(html) && attachments.length === 0
	);
	// Send stays pressable; anything missing is explained when it's pressed.
	const canSend = $derived(!sending && !savingDraft && !attachmentBusy && Boolean(fromAddressId));
	const looksReady = $derived(canSend && Boolean(to.trim()) && (!isHtmlEmpty(html) || attachments.length > 0));
	const draftPayload = $derived({ fromAddressId, to, cc, bcc, subject, html, attachments });
	let lastSaved = $state.raw<typeof draftPayload | null>(untrack(() => draft ? draftPayload : null));
	let failedSave = $state.raw<typeof draftPayload | null>(null);
	const dirty = $derived(draftPayload !== lastSaved && (!isEmpty || Boolean(draftId)));
	$effect(() => {
		void draftPayload;
		if (!dirty || savingDraft || sending || attachmentBusy || failedSave === draftPayload) return;
		const timer = setTimeout(() => void saveDraft(), 1200);
		return () => clearTimeout(timer);
	});
	beforeNavigate((navigation) => {
		if ((!dirty && !attachmentBusy) || sending || !navigation.to) return;
		navigation.cancel();
		if (attachmentBusy) { error = 'Wait for your attachments to finish loading.'; return; }
		const destination = navigation.to.url;
		void saveDraft().then((saved) => {
			if (!saved) return;
			if (destination.origin !== window.location.origin) window.location.href = destination.href;
			else void goto(destination);
		});
	});

	const selectedAddress = $derived(addresses.find((address) => address.id === fromAddressId));
	const fromLabel = $derived(
		selectedAddress?.label
			? `${selectedAddress.label} · ${selectedAddress.address}`
			: (selectedAddress?.address ?? '—')
	);

	let lastFromId = $state('');
	let selectedSignatureId = $state('');
	$effect(() => {
		if (fromAddressId === lastFromId) return;
		lastFromId = fromAddressId;
		selectedSignatureId = defaultComposeSignatureId(
			data.signatures,
			selectedAddress?.signature_id
		);
	});
	const storedSignature = $derived(
		resolveSignatureBody({
			signatures: data.signatures,
			selectedId: selectedSignatureId,
			mailboxSignatureId: selectedAddress?.signature_id,
			mailboxBody: selectedAddress?.signature
		})
	);
	const compiledSignature = $derived(
		compileSignature(parseSignatureConfig(storedSignature), $page.url.origin)
	);

	async function saveDraft() {
		if (savingDraft || attachmentBusy || sending) return false;
		if (isEmpty && !draftId) return true;
		const payload = draftPayload;
		savingDraft = true;
		error = '';

		try {
			const res = await fetch('/api/drafts', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({
					...payload,
					attachments: lastSaved?.attachments === payload.attachments ? undefined : payload.attachments,
					id: draftId ?? undefined,
					text: isHtmlEmpty(payload.html) ? '' : htmlToPlainText(payload.html)
				})
			});
			const body = await res.json();
			if (!res.ok) {
				if (typeof body.id === 'string') draftId = body.id;
				error = body.error ?? 'Could not save your draft.';
				errorKind = 'save';
				failedSave = payload;
				return false;
			}
			draftId = body.id;
			lastSaved = payload;
			failedSave = null;
			savedAt = new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
			return true;
		} catch {
			error = 'Could not save your draft. Check your connection and try again.';
			errorKind = 'save';
			failedSave = payload;
			return false;
		} finally {
			savingDraft = false;
		}
	}

	async function closeComposer() {
		if (attachmentBusy) { error = 'Wait for your attachments to finish loading.'; return; }
		if (dirty && !(await saveDraft())) return;
		if (window.history.length > 1) window.history.back();
		else window.location.href = '/inbox';
	}

	$effect(() => guardAccountChange(async () => {
		if (attachmentBusy || savingDraft || sending) throw new Error('Wait for your draft or message to finish before switching accounts.');
		if (dirty && !(await saveDraft())) throw new Error('Your draft could not be saved. Please save it before switching accounts.');
	}));

	async function discardDraft() {
		if (!draftId) {
			lastSaved = draftPayload;
			window.location.href = '/inbox';
			return;
		}
		const response = await fetch(`/api/drafts/${draftId}`, { method: 'DELETE' });
		if (!response.ok) { error = 'Could not discard this draft. Please try again.'; return; }
		lastSaved = draftPayload;
		window.location.href = '/drafts';
	}

	function submit(event: SubmitEvent) {
		event.preventDefault();
		if (sending || !canSend) return;
		errorKind = 'other';
		const problem = recipientProblem({ to, cc, bcc });
		if (problem) { error = problem; return; }
		if (isHtmlEmpty(html) && attachments.length === 0) {
			error = 'Write a message or attach a file before sending.';
			return;
		}
		if (!subject.trim() && !confirm('Send without a subject?')) return;

		sending = true;
		error = '';
		const payload = {
			sendId: crypto.randomUUID(),
			draftId: draftId ?? undefined,
			fromAddressId,
			to,
			cc: cc.trim() || undefined,
			bcc: bcc.trim() || undefined,
			subject,
			html,
			text: htmlToPlainText(html),
			attachments,
			signatureId: data.signatures.length ? selectedSignatureId || null : undefined
		};

		queueMailSend({
			send: async () => {
				const res = await fetch('/api/mail', {
					method: 'POST',
					headers: { 'Content-Type': 'application/json' },
					body: JSON.stringify(payload)
				});
				const body = await res.json();
				if (!res.ok) throw new Error(body.error ?? 'Your message could not be sent. Please try again.');
				// The page is replaced, so carry any after-send warning to the next one.
				if (typeof body.warning === 'string') { try { sessionStorage.setItem('mail:flash', body.warning); } catch { /* storage unavailable */ } }
				window.location.href = '/sent';
			},
			undo: () => {
				sending = false;
			},
			onError: (message) => {
				error = message;
				errorKind = 'other';
				sending = false;
			}
		});
	}
</script>

<svelte:window
	onbeforeunload={(event) => { if (dirty && !sending) event.preventDefault(); }}
	onkeydown={(event) => {
		if (isMod(event) && event.key === 'Enter') {
			event.preventDefault();
			document.querySelector<HTMLFormElement>('.compose-page')?.requestSubmit();
		}
		if (isMod(event) && event.key.toLowerCase() === 's') {
			event.preventDefault();
			void saveDraft();
		}
	}}
/>

<svelte:head>
	<title>{pageTitle} — Mail</title>
</svelte:head>

<form class="compose-page compose-fullscreen" novalidate onsubmit={submit}>
	<div class="compose-sheet">
		<div class="compose-grab" aria-hidden="true"></div>

		<div class="compose-toolbar">
			<button type="button" class="compose-circle" aria-label="Close" onclick={closeComposer}>
				<Icon name="close-line" size={20} />
			</button>

			<div class="compose-toolbar-meta">
			<span class="saved" role="status">{sending ? 'Sending…' : savingDraft ? 'Saving…' : dirty ? 'Unsaved changes' : savedAt ? `Saved ${savedAt}` : draftId ? 'Draft saved' : ''}</span>
			</div>

			<div class="compose-toolbar-actions">
				<button
					type="button"
					class="compose-circle"
					aria-label="Attach files"
					title="Attach files"
					disabled={sending || attachmentBusy}
					onclick={() => picker?.choose()}
				>
					<Icon name="attachment-2" size={18} />
				</button>
				<button
					type="button"
					class="compose-circle"
					aria-label="More options"
					title="Save draft or discard"
					aria-expanded={showExtras}
					onclick={() => (showExtras = !showExtras)}
				>
					<Icon name="more-2-fill" size={18} />
				</button>
				<button
					type="submit"
					class="compose-circle send"
					class:ready={looksReady}
					aria-label="Send"
					disabled={!canSend}
				>
					<Icon name="arrow-up-line" size={20} />
				</button>
			</div>
		</div>

		{#if showExtras}
			<div class="compose-extras">
				<button
					type="button"
					class="compose-extra-btn"
					disabled={savingDraft || isEmpty}
					onclick={saveDraft}
				>
					<Icon name="save-line" size={16} />
					{savingDraft ? 'Saving…' : 'Save draft'}
				</button>
				{#if draftId}
					<button type="button" class="compose-extra-btn danger" onclick={discardDraft}>
						<Icon name="delete-bin-line" size={16} />
						Discard
					</button>
				{/if}
			</div>
		{/if}

		<h1 class="compose-title">{pageTitle}</h1>

		<div class="compose-canvas">
			<div class="compose-row">
				<label class="compose-label" for="compose-to">To:</label>
				<RecipientField
					id="compose-to"
					label="To"
					bind:value={to}
					disabled={sending}
					required
					placeholder=""
				/>
			</div>

			{#if showDetails}
				<div class="compose-row">
					<label class="compose-label" for="compose-cc">Cc:</label>
						<RecipientField id="compose-cc" label="Cc" bind:value={cc} placeholder="" disabled={sending} />
				</div>
				<div class="compose-row">
					<label class="compose-label" for="compose-bcc">Bcc:</label>
					<RecipientField id="compose-bcc" label="Bcc" bind:value={bcc} placeholder="" disabled={sending} />
				</div>
				<div class="compose-row">
					<span class="compose-label">From:</span>
					{#if addresses.length > 1}
						<select
							value={fromAddressId}
							onchange={(event) => (chosenAddressId = event.currentTarget.value)}
							class="compose-input compose-select"
							aria-label="Send from"
							disabled={sending}
						>
							{#each addresses as address (address.id)}
								<option value={address.id}>
									{address.label ? `${address.label} · ${address.address}` : address.address}
								</option>
							{/each}
						</select>
					{:else}
						<span class="compose-meta-value">{fromLabel}</span>
					{/if}
				</div>
			{:else}
				<button type="button" class="compose-row compose-meta-toggle" onclick={() => (showDetails = true)}>
					<span class="compose-label">Cc/Bcc, From:</span>
					<span class="compose-meta-value">{fromLabel}</span>
				</button>
			{/if}

			<div class="compose-row">
				<label class="compose-label" for="compose-subject">Subject:</label>
				<input
					id="compose-subject"
					type="text"
					bind:value={subject}
					maxlength={200}
					disabled={sending}
					class="compose-input"
				/>
			</div>

			<div class="compose-body">
				<RichTextEditor bind:html {attachments} embedded minHeight={280} placeholder="Write your message…" disabled={sending} onFiles={(files) => picker?.addFiles(files)} />
			</div>

			<div class="compose-attachments">
				<AttachmentPicker bind:this={picker} bind:attachments bind:busy={attachmentBusy} disabled={sending} />
			</div>
			{#if data.signatures.length > 0}
				<div class="compose-signature">
					<SignaturePicker bind:value={selectedSignatureId} signatures={data.signatures} disabled={sending} />
					{#if compiledSignature.html}
						<SignaturePreview html={compiledSignature.html} />
					{/if}
				</div>
			{/if}
		</div>

		{#if error}
			<p class="compose-error" role="alert">{error}{#if errorKind === 'save'} <button type="button" onclick={saveDraft} disabled={savingDraft || sending}>Retry saving</button>{/if}</p>
		{/if}
	</div>
</form>

<style>
	.compose-page {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
	}

	.compose-sheet {
		display: flex;
		flex-direction: column;
		flex: 1;
		min-height: 0;
		background: var(--color-surface);
	}

	.compose-grab {
		display: none;
	}

	.compose-toolbar {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		padding: 0.75rem 1rem 0.25rem;
	}

	.compose-toolbar-meta {
		flex: 1;
		min-width: 0;
		text-align: center;
	}

	.compose-toolbar-actions {
		display: flex;
		align-items: center;
		gap: 0.5rem;
	}

	.compose-circle {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 2.25rem;
		height: 2.25rem;
		border: none;
		border-radius: 999px;
		color: var(--color-text-secondary);
		background: var(--color-well);
		transition: background 0.15s, color 0.15s, opacity 0.15s;
	}

	.compose-circle.send {
		color: var(--color-muted);
	}

	.compose-circle.send.ready {
		color: var(--color-on-accent);
		background: var(--color-accent);
	}

	.compose-circle:disabled {
		opacity: 0.45;
		cursor: not-allowed;
	}

	.saved {
		font-size: 0.75rem;
		color: var(--color-muted);
	}

	.compose-extras {
		display: flex;
		flex-wrap: wrap;
		gap: 0.5rem;
		padding: 0 1rem 0.5rem;
	}

	.compose-extra-btn {
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		padding: 0.375rem 0.625rem;
		border: none;
		border-radius: 999px;
		font-size: 0.8125rem;
		color: var(--color-text-secondary);
		background: var(--color-well);
	}

	.compose-extra-btn.danger {
		color: var(--color-danger);
	}

	.compose-title {
		padding: 0.25rem 1rem 0.75rem;
		font-size: 2rem;
		font-weight: 700;
		line-height: 1.1;
		letter-spacing: -0.03em;
	}

	.compose-canvas {
		flex: 1;
		display: flex;
		flex-direction: column;
		padding: 0 1rem 1.5rem;
	}

	.compose-row {
		display: flex;
		align-items: center;
		gap: 0.375rem;
		min-height: 2.75rem;
		padding: 0.375rem 0;
		box-shadow: inset 0 -1px 0 var(--color-line);
	}

	.compose-meta-toggle {
		width: 100%;
		border: none;
		background: transparent;
		text-align: left;
		cursor: pointer;
	}

	.compose-label {
		flex-shrink: 0;
		font-size: 1.0625rem;
		color: var(--color-muted);
		white-space: nowrap;
	}

	.compose-meta-value {
		flex: 1;
		min-width: 0;
		overflow: hidden;
		text-overflow: ellipsis;
		white-space: nowrap;
		font-size: 1.0625rem;
		color: var(--color-text-secondary);
	}

	.compose-input {
		flex: 1;
		min-width: 0;
		border: none;
		font-size: 1.0625rem;
		color: var(--color-text);
		background: transparent;
		outline: none;
	}

	.compose-input::placeholder {
		color: var(--color-muted);
	}

	.compose-select {
		padding: 0;
		appearance: none;
	}

	.compose-body {
		flex: 1;
		min-height: 0;
		padding-top: 0.25rem;
	}

	.compose-body :global(.editor-shell) {
		height: 100%;
	}

	.compose-body :global(.editor) {
		min-height: 18rem;
		font-size: 1.0625rem;
		line-height: 1.45;
	}

	.compose-attachments,
	.compose-signature {
		margin-top: 1rem;
		padding-top: 1rem;
		box-shadow: inset 0 1px 0 var(--color-line);
	}

	.compose-signature {
		display: flex;
		flex-direction: column;
		gap: 0.5rem;
	}

	.compose-error {
		margin: 0 1rem 1rem;
		font-size: 0.875rem;
		color: var(--color-danger);
	}

	.compose-row :global(.field-input) {
		font-size: 1.0625rem;
	}

	@media (min-width: 901px) {
		.compose-title {
			font-size: 1.75rem;
		}

		.compose-body :global(.editor) {
			min-height: 14rem;
		}
	}

	@media (max-width: 900px) {
		.compose-circle { width: 2.75rem; height: 2.75rem; }
		.compose-grab {
			display: block;
			width: 2.25rem;
			height: 0.3125rem;
			margin: 0.375rem auto 0;
			border-radius: 999px;
			background: var(--color-line-strong);
		}

		.compose-toolbar {
			padding-top: max(0.5rem, env(safe-area-inset-top));
		}

		.compose-title {
			font-size: 2.125rem;
		}

		.compose-canvas {
			flex: 1;
			min-height: 0;
			overflow: auto;
			padding-bottom: env(safe-area-inset-bottom);
		}

		.compose-body {
			flex: 1;
			display: flex;
			flex-direction: column;
			min-height: 12rem;
		}

		.compose-body :global(.toolbar) {
			display: none;
		}

		.compose-body :global(.editor-shell) {
			flex: 1;
			display: flex;
			flex-direction: column;
		}

		.compose-body :global(.editor) {
			flex: 1;
			min-height: 12rem;
		}
	}
</style>
