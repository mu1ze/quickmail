<script lang="ts">
	import HubShell from '$lib/components/hub/HubShell.svelte';
	import DesktopNotifications from '$lib/components/DesktopNotifications.svelte';
	import BrrrNotifications from '$lib/components/BrrrNotifications.svelte';
	import NotificationRules from '$lib/components/NotificationRules.svelte';
	import type { LayoutData } from '../$types';

	let { data }: { data: LayoutData } = $props();
</script>

<svelte:head>
	<title>Notifications — Settings</title>
</svelte:head>

<HubShell title="Notifications" backHref="/settings" description="Get told about new mail on this device, your phone, or both, and only for the mail that matters.">
	<DesktopNotifications configured={data.push.configured} publicKey={data.push.publicKey} embedded />
	<div class="stack-gap"></div>
	<details class="advanced" open={data.brrr.configured}>
		<summary>Phone alerts through the Brrr app <span class="advanced-tag">Advanced</span></summary>
		<BrrrNotifications initial={data.brrr} sounds={data.brrrSounds} embedded />
	</details>
	<div class="stack-gap"></div>
	<NotificationRules initial={data.notificationPrefs} />
</HubShell>

<style>
	.stack-gap {
		height: 1.25rem;
	}
	.advanced summary { cursor: pointer; padding: 0.5rem 0.25rem; font-size: 0.875rem; font-weight: 600; color: var(--color-text-secondary); }
	.advanced[open] summary { margin-bottom: 0.5rem; }
	.advanced-tag { margin-left: 0.375rem; font-size: 0.6875rem; font-weight: 500; color: var(--color-text-tertiary, var(--color-text-secondary)); }
</style>
