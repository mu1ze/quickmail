<script lang="ts">
	import { untrack } from 'svelte';
	import { invalidateAll } from '$app/navigation';
	import HubShell from '$lib/components/hub/HubShell.svelte';
	import GroupedPanel from '$lib/components/hub/GroupedPanel.svelte';
	import SettingRow from '$lib/components/settings/SettingRow.svelte';
	import { UNDO_SEND_CHOICES, undoSendLabel } from '$lib/undo-send';
	import { requestError, requireOk } from '$lib/utils/request';
	import type { LayoutData } from '../$types';

	let { data }: { data: LayoutData } = $props();

	let seconds = $state(untrack(() => data.undoSendSeconds));
	let saving = $state(false);
	let error = $state('');
	let status = $state('');

	async function save(next: number) {
		const previous = seconds;
		seconds = next;
		saving = true;
		error = '';
		status = '';
		try {
			const response = await fetch('/api/settings/sending', {
				method: 'PUT',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify({ undoSendSeconds: next })
			});
			await requireOk(response);
			seconds = ((await response.json()) as { undoSendSeconds: number }).undoSendSeconds;
			await invalidateAll();
			status = 'Saved';
		} catch (cause) {
			seconds = previous;
			error = requestError(cause);
		} finally {
			saving = false;
		}
	}
</script>

<svelte:head>
	<title>Sending — Settings</title>
</svelte:head>

<HubShell title="Sending" backHref="/settings" description="What happens after you press Send.">
	<GroupedPanel title="Undo send" hint="After you press Send, the message waits this long before it goes out. Press Undo in that time to bring it back to edit. Closing the tab sends it right away." flush>
		<SettingRow label="Undo time" id="undo-send-seconds" description="How long you have to press Undo after sending.">
			{#snippet control()}
				<select id="undo-send-seconds" class="field" disabled={saving} value={seconds} onchange={(event) => save(Number(event.currentTarget.value))}>
					{#each UNDO_SEND_CHOICES as choice (choice)}<option value={choice}>{undoSendLabel(choice)}</option>{/each}
				</select>
			{/snippet}
		</SettingRow>
	</GroupedPanel>
	{#if error}<p class="message error" role="alert">{error}</p>{:else if status}<p class="message" role="status">{status}</p>{/if}
</HubShell>

<style>
	.field { min-height: 2.25rem; padding: 0 0.6rem; border-radius: 9px; font-size: 0.8125rem; color: var(--color-text); background: var(--color-well); border: 1px solid transparent; }
	.field:focus { border-color: var(--color-focus-line); outline: none; }
	.message { margin-top: 0.75rem; font-size: 0.8125rem; color: var(--color-text-secondary); }
	.message.error { color: var(--color-danger); }
</style>
