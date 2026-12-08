<script lang="ts">
	import { NETWORK_ERROR } from '$lib/utils/request';
	import Icon from '$lib/components/Icon.svelte';
	import WizardShell from '$lib/components/WizardShell.svelte';
	import DomainPicker from '$lib/components/DomainPicker.svelte';
	import AddressField from '$lib/components/AddressField.svelte';
	import {
		missingProviderTitle,
		noDomainsBody,
		noDomainsTitle,
		onboardingSubtitle,
		providerName
	} from '$lib/provider-copy';
	import type { PageData } from './$types';

	let { data }: { data: PageData } = $props();

	let selected = $state<string[]>([]);
	let customDomain = $state('');
	let connecting = $state(false);
	let creating = $state(false);
	let error = $state('');

	let localPart = $state('');
	let addressDomainId = $state('');

	// Seed the picker with the first connected domain once data is available.
	$effect(() => {
		if (!addressDomainId && data.addressableDomains[0]) {
			addressDomainId = data.addressableDomains[0].id;
		}
	});

	// Step 1 only appears for an admin who hasn't connected anything yet.
	const needsDomain = $derived(data.domains.length === 0);
	const canClaim = $derived(data.addressableDomains.length > 0);
	const connectable = $derived(data.available.filter((domain) => !domain.connected));
	const typedDomain = $derived(customDomain.trim().toLowerCase().replace(/^@/, ''));
	const cleanLocal = $derived(localPart.trim().toLowerCase().replace(/@.*$/, ''));
	const activeDomain = $derived(
		data.addressableDomains.find((domain) => domain.id === addressDomainId)
	);

	async function connectDomains() {
		const domainIds = typedDomain ? [...selected, typedDomain] : selected;
		if (domainIds.length === 0) {
			error = connectable.length === 0 ? 'Enter a domain to continue' : 'Pick at least one domain to continue';
			return;
		}

		connecting = true;
		error = '';

		try {
			const res = await fetch('/api/domains', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ domainIds })
			});
			const body = await res.json();
			if (!res.ok) {
				error = body.error ?? 'Could not connect that domain';
				return;
			}
			window.location.reload();
		} catch {
			error = NETWORK_ERROR;
		} finally {
			connecting = false;
		}
	}

	async function claimAddress(event: SubmitEvent) {
		event.preventDefault();
		creating = true;
		error = '';

		try {
			const res = await fetch('/api/addresses', {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ domainId: addressDomainId, localPart: cleanLocal })
			});
			const body = await res.json();
			if (!res.ok) {
				error = body.error ?? 'Could not create that address';
				return;
			}
			window.location.href = '/inbox';
		} catch {
			error = NETWORK_ERROR;
		} finally {
			creating = false;
		}
	}
</script>

<svelte:head>
	<title>Get started — Mail</title>
</svelte:head>

<WizardShell
	title={needsDomain ? 'Connect a domain' : 'Claim your address'}
	subtitle={needsDomain
		? onboardingSubtitle(data.providerKind)
		: canClaim
			? "Choose the address you'll send and receive mail from."
			: 'Waiting on your admin'}
	partner={needsDomain}
	partnerKind={data.providerKind}
	partnerCaption={`Mail + ${providerName(data.providerKind)}`}
>
	{#if needsDomain}
		{#if !data.isAdmin}
			<div class="surface-lg notice">
				<Icon name="time-line" size={18} />
				<div>
					<p class="notice-title">Waiting on your admin</p>
					<p class="notice-body">No domain has been connected yet. Ask an admin to finish setup.</p>
				</div>
			</div>
		{:else if !data.providerConfigured || data.loadError}
			<div class="surface-lg notice notice-warn">
				<Icon name={data.providerConfigured ? 'error-warning-line' : 'key-2-line'} size={18} />
				<div>
					<p class="notice-title">
						{data.providerConfigured ? "Couldn't load your domains" : missingProviderTitle(data.providerKind)}
					</p>
					<p class="notice-body">{data.loadError}</p>
				</div>
			</div>
		{:else}
			{#if connectable.length === 0}
				<div class="surface-lg notice">
					<Icon name="global-line" size={18} />
					<div>
						<p class="notice-title">{noDomainsTitle(data.providerKind)}</p>
						<p class="notice-body">
							{noDomainsBody(data.providerKind)}
						</p>
					</div>
				</div>
			{:else}
				<DomainPicker domains={connectable} bind:selected />
			{/if}

			<label class="field-title" for="custom-domain">
				{connectable.length === 0 ? 'Domain' : 'Or type a different domain'}
			</label>
			<input
				id="custom-domain"
				type="text"
				bind:value={customDomain}
				placeholder="yourdomain.com"
				class="text-input"
				inputmode="url"
				autocomplete="off"
				autocapitalize="none"
				spellcheck="false"
			/>

			{#if error}<p class="error">{error}</p>{/if}

			<button
				type="button"
				class="btn-primary w-full py-2.5 mt-4"
				disabled={connecting}
				onclick={connectDomains}
			>
				{connecting
					? 'Connecting…'
					: `Continue with ${selected.length + (typedDomain ? 1 : 0) || 'no'} domain${selected.length + (typedDomain ? 1 : 0) === 1 ? '' : 's'}`}
			</button>
		{/if}
	{:else if !canClaim}
		<div class="surface-lg notice">
			<Icon name="time-line" size={18} />
			<div>
				<p class="notice-title">Waiting on your admin</p>
				<p class="notice-body">
					You don't have permission to claim an address on a connected domain yet. Ask an admin
					to grant access.
				</p>
			</div>
		</div>
	{:else}
		<form class="surface-lg address-card" onsubmit={claimAddress}>
			<AddressField
				bind:localPart
				bind:domainId={addressDomainId}
				domains={data.addressableDomains}
			/>

			{#if cleanLocal && activeDomain}
				<p class="preview">
					You'll send and receive as <strong>{cleanLocal}@{activeDomain.name}</strong>
				</p>
			{/if}

			{#if activeDomain && !activeDomain.receiving_enabled}
				<p class="hint">
					<Icon name="information-line" size={14} />
					Receiving isn't enabled on {activeDomain.name} — you can send, but inbound mail won't
					arrive.
				</p>
			{/if}

			{#if error}<p class="error">{error}</p>{/if}

			<button
				type="submit"
				class="btn-primary w-full py-2.5 mt-4"
				disabled={creating || !cleanLocal}
			>
				{creating ? 'Creating…' : 'Go to inbox'}
			</button>
		</form>

		{#if data.isAdmin}
			<p class="footnote">
				Want more than one domain here? Add them any time from <a href="/admin/domains">Admin → Domains</a>.
			</p>
		{/if}
	{/if}
</WizardShell>

<style>
	.address-card {
		padding: 1.5rem;
	}

	.field-title {
		display: block;
		margin-top: 1.25rem;
		font-size: 0.8125rem;
		color: var(--color-text-secondary);
	}

	.text-input {
		width: 100%;
		margin-top: 0.5rem;
		padding: 0.625rem 0.875rem;
		border-radius: 0.625rem;
		font-size: 0.9375rem;
		background: var(--color-surface-muted);
		box-shadow: inset 0 0 0 1px var(--color-line);
		outline: none;
	}

	.text-input:focus {
		box-shadow: inset 0 0 0 1px var(--color-focus-line), 0 0 0 3px var(--color-focus-halo);
	}

	.preview {
		margin-top: 0.75rem;
		font-size: 0.8125rem;
		color: var(--color-text-secondary);
	}

	.notice {
		display: flex;
		gap: 0.75rem;
		padding: 1.25rem;
		color: var(--color-text-secondary);
	}

	.notice-warn {
		box-shadow: 0 0 0 1px var(--tone-notice-line), var(--shadow-sm);
	}

	.notice-title {
		font-size: 0.875rem;
		font-weight: 600;
		color: var(--color-text);
	}

	.notice-body {
		margin-top: 0.25rem;
		font-size: 0.8125rem;
		line-height: 1.5;
	}

	.hint {
		display: flex;
		align-items: flex-start;
		gap: 0.375rem;
		margin-top: 0.875rem;
		font-size: 0.75rem;
		line-height: 1.5;
		color: var(--color-muted);
	}

	.error {
		margin-top: 0.75rem;
		font-size: 0.8125rem;
		color: var(--color-danger);
	}

	.footnote {
		margin-top: 1rem;
		text-align: center;
		font-size: 0.75rem;
		color: var(--color-muted);
	}

	.footnote a {
		color: var(--color-text-secondary);
		text-decoration: underline;
	}
</style>
