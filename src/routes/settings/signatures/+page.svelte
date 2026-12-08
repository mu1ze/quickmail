<script lang="ts">
	import { untrack } from 'svelte';
	import HubShell from '$lib/components/hub/HubShell.svelte';
	import GroupedPanel from '$lib/components/hub/GroupedPanel.svelte';
	import Icon from '$lib/components/Icon.svelte';
	import SignatureEditor from '$lib/components/SignatureEditor.svelte';
	import {
		MAX_EMAIL_SIGNATURE_LENGTH,
		MAX_SAVED_SIGNATURES,
		type SavedSignature
	} from '$lib/email-signature';
	import { invalidateAll } from '$app/navigation';
	import type { LayoutData } from '../$types';

	let { data }: { data: LayoutData } = $props();

	let signatures = $state<SavedSignature[]>(untrack(() => data.signatures));
	let activeSignatureId = $state(untrack(() => data.signatures[0]?.id ?? ''));
	let nameDraft = $state(untrack(() => data.signatures[0]?.name ?? 'Signature'));
	let bodyDraft = $state(untrack(() => data.signatures[0]?.body ?? ''));
	let signatureBusy = $state(false);
	let signatureError = $state('');
	let createError = $state('');
	let signatureSaved = $state(false);
	let editor = $state<ReturnType<typeof SignatureEditor>>();

	// Which signature each address uses — set here, the one place for signatures.
	let addressBusy = $state('');
	let addressError = $state('');
	async function setAddressSignature(addressId: string, signatureId: string) {
		addressBusy = addressId;
		addressError = '';
		try {
			const res = await fetch(`/api/addresses/${addressId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ signatureId: signatureId || null })
			});
			if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'Could not save that choice. Please try again.');
			await invalidateAll();
		} catch (cause) {
			addressError = cause instanceof Error && cause.message !== 'Failed to fetch' ? cause.message : "Couldn't reach QuickMail. Check your connection and try again.";
		} finally {
			addressBusy = '';
		}
	}

	const activeSignature = $derived(
		signatures.find((signature) => signature.id === activeSignatureId) ?? null
	);

	function selectSignature(id: string) {
		activeSignatureId = id;
		const next = signatures.find((signature) => signature.id === id);
		nameDraft = next?.name ?? 'Signature';
		bodyDraft = next?.body ?? '';
		signatureSaved = false;
		signatureError = '';
		createError = '';
	}

	function applySignatures(next: SavedSignature[], preferId?: string) {
		signatures = next;
		const id =
			(preferId && next.some((signature) => signature.id === preferId) ? preferId : null) ??
			next.find((signature) => signature.is_default)?.id ??
			next[0]?.id ??
			'';
		selectSignature(id);
	}

	async function addSignature() {
		if (signatureBusy || signatures.length >= MAX_SAVED_SIGNATURES) return;
		signatureBusy = true;
		createError = '';
		signatureSaved = false;
		try {
			const res = await fetch('/api/signatures', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}'
			});
			const body = await res.json().catch(() => ({}));
			if (!res.ok) {
				createError = body.error ?? 'Could not add a signature';
				return;
			}
			const created = (body.signatures as SavedSignature[]).at(-1);
			applySignatures(body.signatures, created?.id);
		} catch {
			createError = 'Network error';
		} finally {
			signatureBusy = false;
		}
	}

	async function saveSignature(event?: SubmitEvent) {
		event?.preventDefault();
		if (!activeSignatureId) {
			await addSignature();
			return;
		}
		signatureBusy = true;
		signatureError = '';
		signatureSaved = false;
		try {
			// Finish rendering any effects and upload them before the signature points at them.
			if (editor) bodyDraft = await editor.bake();
			const res = await fetch(`/api/signatures/${activeSignatureId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ name: nameDraft, body: bodyDraft })
			});
			const body = await res.json();
			if (!res.ok) {
				signatureError = body.error ?? 'Could not save signature';
				return;
			}
			applySignatures(body.signatures, activeSignatureId);
			signatureSaved = true;
		} catch (cause) {
			signatureError = cause instanceof Error && cause.message !== 'Failed to fetch' ? cause.message : 'Network error';
		} finally {
			signatureBusy = false;
		}
	}

	async function makeSignatureDefault() {
		if (!activeSignatureId || activeSignature?.is_default) return;
		signatureBusy = true;
		signatureError = '';
		try {
			const res = await fetch(`/api/signatures/${activeSignatureId}`, {
				method: 'PATCH',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ isDefault: true })
			});
			const body = await res.json();
			if (!res.ok) {
				signatureError = body.error ?? 'Could not set the default';
				return;
			}
			applySignatures(body.signatures, activeSignatureId);
		} catch {
			signatureError = 'Network error';
		} finally {
			signatureBusy = false;
		}
	}

	async function deleteActiveSignature() {
		if (!activeSignatureId) return;
		signatureBusy = true;
		signatureError = '';
		signatureSaved = false;
		try {
			const res = await fetch(`/api/signatures/${activeSignatureId}`, { method: 'DELETE' });
			const body = await res.json();
			if (!res.ok) {
				signatureError = body.error ?? 'Could not delete that signature';
				return;
			}
			applySignatures(body.signatures);
		} catch {
			signatureError = 'Network error';
		} finally {
			signatureBusy = false;
		}
	}
</script>

<svelte:head>
	<title>Signatures — Settings</title>
</svelte:head>

<HubShell
	title="Signatures"
	backHref="/settings"
	description="Keep up to {MAX_SAVED_SIGNATURES} and pick one per message when you write."
>
	<GroupedPanel>
		<div class="signature-tabs" role="tablist" aria-label="Saved signatures">
			{#each signatures as signature (signature.id)}
				<button
					type="button"
					role="tab"
					class="signature-tab"
					class:active={signature.id === activeSignatureId}
					aria-selected={signature.id === activeSignatureId}
					disabled={signatureBusy}
					onclick={() => selectSignature(signature.id)}
				>
					{signature.name}
					{#if signature.is_default}<span class="tab-default">Default</span>{/if}
				</button>
			{/each}
			{#if signatures.length < MAX_SAVED_SIGNATURES}
				<button
					type="button"
					class="signature-tab add"
					disabled={signatureBusy}
					onclick={addSignature}
				>
					<Icon name="add-line" size={14} />
					New
				</button>
			{/if}
		</div>
		{#if createError}<p class="error" role="alert">{createError}</p>{/if}

		{#if activeSignature}
			<form class="signature-form" onsubmit={saveSignature}>
				<label class="field-title" for="signature-name">Name</label>
				<input
					id="signature-name"
					class="text-input"
					bind:value={nameDraft}
					maxlength="40"
					disabled={signatureBusy}
					placeholder="Work"
				/>

				<SignatureEditor
					bind:this={editor}
					bind:value={bodyDraft}
					disabled={signatureBusy}
					placeholderName={data.userName}
				/>

				<div class="signature-actions">
					<span class="character-count">{bodyDraft.length}/{MAX_EMAIL_SIGNATURE_LENGTH}</span>
					<div class="signature-buttons">
						{#if !activeSignature.is_default}
							<button
								type="button"
								class="btn-ghost"
								disabled={signatureBusy}
								onclick={makeSignatureDefault}
							>
								Make default
							</button>
						{/if}
						<button
							type="button"
							class="btn-ghost"
							disabled={signatureBusy}
							onclick={deleteActiveSignature}
						>
							Delete
						</button>
						<button type="submit" class="btn-primary" disabled={signatureBusy}>
							{signatureBusy ? 'Saving…' : 'Save'}
						</button>
					</div>
				</div>

				{#if signatureError}<p class="error">{signatureError}</p>{/if}
				{#if signatureSaved}<p class="saved">Saved</p>{/if}
			</form>
		{:else}
			<p class="empty-signatures">No signatures yet.</p>
			<button type="button" class="btn-primary" disabled={signatureBusy} onclick={addSignature}>
				Create a signature
			</button>
		{/if}
	</GroupedPanel>

	{#if data.addresses.length > 0 && signatures.length > 0}
		<div id="per-address">
			<GroupedPanel title="Signature for each address" hint="Used when you write from that address. You can still change it on each message.">
				<ul class="per-address">
					{#each data.addresses as address (address.id)}
						<li>
							<label for="sig-{address.id}">{address.address}</label>
							<select
								id="sig-{address.id}"
								class="text-input"
								value={address.signature_id ?? (address.signature ? '__custom' : '')}
								disabled={addressBusy === address.id}
								onchange={(event) => setAddressSignature(address.id, event.currentTarget.value === '__custom' ? '' : event.currentTarget.value)}
							>
								<option value="">Account default</option>
								{#if address.signature && !address.signature_id}<option value="__custom">Custom for this address</option>{/if}
								{#each signatures as signature (signature.id)}<option value={signature.id}>{signature.name}</option>{/each}
							</select>
						</li>
					{/each}
				</ul>
				{#if addressError}<p class="address-error" role="alert">{addressError}</p>{/if}
			</GroupedPanel>
		</div>
	{/if}
</HubShell>

<style>
	.per-address { display: grid; gap: 0.625rem; }
	.per-address li { display: flex; align-items: center; justify-content: space-between; gap: 0.75rem; flex-wrap: wrap; font-size: 0.8125rem; }
	.per-address label { min-width: 0; overflow-wrap: anywhere; color: var(--color-text); }
	.per-address select { max-width: 14rem; min-height: 2.25rem; padding: 0 0.6rem; border-radius: 9px; font-size: 0.8125rem; color: var(--color-text); background: var(--color-well); border: 1px solid transparent; }
	.per-address select:focus { border-color: var(--color-focus-line); outline: none; }
	.address-error { margin-top: 0.5rem; font-size: 0.8125rem; color: var(--color-danger); }
	.signature-tabs {
		display: flex;
		flex-wrap: wrap;
		gap: 0.375rem;
	}

	.signature-tab {
		display: inline-flex;
		align-items: center;
		gap: 0.35rem;
		padding: 0.4rem 0.7rem;
		border-radius: 999px;
		font-size: 0.8125rem;
		color: var(--color-text-secondary);
		box-shadow: inset 0 0 0 1px var(--color-line);
	}

	.signature-tab:hover:not(:disabled) {
		background: var(--color-well);
	}

	.signature-tab.active {
		color: var(--color-text);
		box-shadow: inset 0 0 0 2px var(--color-accent);
	}

	.signature-tab.add {
		color: var(--color-muted);
	}

	.tab-default {
		font-size: 0.6875rem;
		color: var(--color-muted);
	}

	.signature-form {
		margin-top: 1rem;
	}

	.field-title {
		display: block;
		margin-top: 0.25rem;
		font-size: 0.8125rem;
		color: var(--color-text-secondary);
	}

	.text-input {
		width: 100%;
		padding: 0.625rem 0.875rem;
		border-radius: 0.625rem;
		font-size: 0.9375rem;
		background: var(--color-well);
		box-shadow: inset 0 0 0 1px var(--color-line);
		outline: none;
	}

	.text-input:focus {
		box-shadow: inset 0 0 0 1px var(--color-focus-line), 0 0 0 3px var(--color-focus-halo);
	}

	.signature-actions {
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 0.75rem;
		margin-top: 0.75rem;
	}

	/* Keep save in reach while scrolling a long signature form. */
	@media (min-width: 901px) {
		.signature-actions {
			position: sticky;
			bottom: 0;
			z-index: 2;
			margin: 1rem -1.125rem -1rem;
			padding: 0.75rem 1.125rem;
			border-radius: 0 0 16px 16px;
			background: var(--color-surface);
			box-shadow: inset 0 1px 0 var(--color-line);
		}
	}

	.character-count {
		font-size: 0.75rem;
		color: var(--color-muted);
	}

	.signature-buttons {
		display: flex;
		flex-wrap: wrap;
		justify-content: flex-end;
		gap: 0.375rem;
	}

	.empty-signatures {
		margin: 0.75rem 0;
		font-size: 0.875rem;
		color: var(--color-muted);
	}

	.error {
		margin-top: 0.75rem;
		font-size: 0.8125rem;
		color: var(--color-danger);
	}

	.saved {
		margin-top: 0.75rem;
		font-size: 0.8125rem;
		color: var(--tone-good-fg);
	}
</style>
