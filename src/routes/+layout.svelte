<script lang="ts">
	import './layout.css';
	import { goto, invalidateAll, onNavigate } from '$app/navigation';
	import { page } from '$app/stores';
	import favicon from '$lib/assets/favicon.svg';
	import Sidebar from '$lib/components/Sidebar.svelte';
	import Topbar from '$lib/components/Topbar.svelte';
	import AccountSwitcher from '$lib/components/AccountSwitcher.svelte';
	import MobileDock from '$lib/components/MobileDock.svelte';
	import CommandPalette from '$lib/components/CommandPalette.svelte';
	import ShortcutSheet from '$lib/components/ShortcutSheet.svelte';
	import UndoToast from '$lib/components/UndoToast.svelte';
	import { disablePushForCurrentAccount } from '$lib/push-client';
	import { bindPendingSendFlush, setUndoSendSeconds } from '$lib/pending-send';
	import { finishAccountChange, prepareAccountChange, watchAccountSession } from '$lib/account-client';
	import { requireOk } from '$lib/utils/request';
	import { untrack } from 'svelte';
	import { armGoChord, consumeGoChord, isMod, isTypingTarget } from '$lib/shortcuts';
	import { watchSystemTheme } from '$lib/theme';
	import { runUndo, showUndo } from '$lib/undo';
	import { setShellContext } from '$lib/shell-context';
	import { requestSearchFocus } from '$lib/search-focus';
	import { requestNewEvent } from '$lib/calendar/ui-state';
	import {
		hideDockSearch,
		hideMobileDock,
		hideTopbar,
		hideTopbarOnMobile,
		isCalendarRoute,
		isComposeRoute,
		isHubRoute,
		isMailRoute,
		isMailboxRoute,
		resolveSearchFocusAction
	} from '$lib/shell-chrome';
	import type { LayoutData } from './$types';

	// Crossfade the content pane between routes (list <-> message); filter and page
	// changes within the same route stay instant, and reduced-motion skips it.
	onNavigate((navigation) => {
		if (!document.startViewTransition || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
		if (navigation.from?.url.pathname === navigation.to?.url.pathname) return;
		return new Promise<void>((resolve) => {
			document.startViewTransition(async () => { resolve(); await navigation.complete; });
		});
	});

	const hubRoute = $derived(isHubRoute($page.url.pathname));

	let { children, data }: { children: import('svelte').Snippet; data: LayoutData } = $props();

	// Onboarding runs before the user has an address, so the shell would be empty.
	const showShell = $derived(Boolean(data.user) && !['/onboarding', '/login', '/recover'].includes($page.url.pathname));
	let accountChanged = $state(false);
	let accountChangeDialog = $state<HTMLDialogElement>();
	$effect(() => watchAccountSession(untrack(() => data.user?.id ?? null), () => { accountChanged = true; }));
	$effect(() => { if (accountChanged) accountChangeDialog?.showModal(); });

	let collapsed = $state(false);
	let mobileOpen = $state(false);
	let searchInput = $state<HTMLInputElement | null>(null);
	let paletteOpen = $state(false);
	let sheetOpen = $state(false);
	let mobileViewport = $state(false);

	const composing = $derived(isComposeRoute($page.url.pathname));
	const mailboxRoute = $derived(isMailboxRoute($page.url.pathname));
	const mailRoute = $derived(isMailRoute($page.url.pathname));
	const calendarRoute = $derived(isCalendarRoute($page.url.pathname));
	const hideMobileTopbar = $derived(hideTopbarOnMobile($page.url.pathname));
	const hideAllTopbar = $derived(hideTopbar($page.url.pathname));
	const hideHubSearch = $derived(hideDockSearch($page.url.pathname));
	const hideDock = $derived(hideMobileDock($page.url.pathname));

	// app.html already applied the theme; this keeps "System" live afterwards.
	$effect(() => watchSystemTheme());

	// An installed app has no reload button and iOS keeps it suspended in the background,
	// so pick up new mail when it comes back to the foreground after a while.
	$effect(() => {
		if (!showShell) return;
		let hiddenAt = 0;
		const onVisibility = () => {
			if (document.visibilityState === 'hidden') hiddenAt = Date.now();
			else if (hiddenAt && Date.now() - hiddenAt > 30_000) void invalidateAll();
		};
		document.addEventListener('visibilitychange', onVisibility);
		return () => document.removeEventListener('visibilitychange', onVisibility);
	});

	// The unread count on the home-screen icon (iOS 16.4+ once notifications are allowed).
	$effect(() => {
		const unread = showShell ? (data.counts?.inbox_unread ?? 0) : 0;
		const nav = navigator as Navigator & { setAppBadge?: (n?: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
		if (!nav.setAppBadge) return;
		void (unread > 0 ? nav.setAppBadge(unread) : nav.clearAppBadge?.())?.catch(() => {});
	});

	// Remember the collapsed sidebar between visits.
	$effect(() => {
		collapsed = localStorage.getItem('mail:sidebar-collapsed') === '1';
	});

	function toggleCollapsed(next: boolean) {
		localStorage.setItem('mail:sidebar-collapsed', next ? '1' : '0');
	}

	$effect(() => {
		toggleCollapsed(collapsed);
	});

	let lastPath = '';
	$effect(() => {
		const path = $page.url.pathname;
		if (lastPath && path !== lastPath) mobileOpen = false;
		lastPath = path;
	});

	$effect(() => {
		document.body.classList.toggle('nav-open', mobileOpen);
		return () => document.body.classList.remove('nav-open');
	});

	$effect(() => {
		document.body.classList.toggle('compose-open', composing);
		return () => document.body.classList.remove('compose-open');
	});

	$effect(() => {
		if (!showShell) return;
		return bindPendingSendFlush();
	});

	$effect(() => setUndoSendSeconds(data.undoSendSeconds));

	// A message set just before a full page load (for example "sent, but not saved to Sent").
	$effect(() => {
		if (!showShell) return;
		try {
			const flash = sessionStorage.getItem('mail:flash');
			if (flash) { sessionStorage.removeItem('mail:flash'); showUndo(flash, undefined, 12_000); }
		} catch { /* storage unavailable */ }
	});

	$effect(() => {
		const query = window.matchMedia('(max-width: 900px)');
		const sync = () => {
			mobileViewport = query.matches;
		};
		sync();
		query.addEventListener('change', sync);
		return () => query.removeEventListener('change', sync);
	});

	const GO_DEST: Record<string, string> = {
		i: '/inbox',
		s: '/starred',
		d: '/drafts',
		t: '/sent',
		b: '/later',
		e: '/trash',
		a: '/all',
		c: '/calendar'
	};

	function onWindowKeydown(event: KeyboardEvent) {
		if (event.key === 'Escape' && mobileOpen && !document.querySelector('dialog[open]')) mobileOpen = false;
		if (!showShell) return;
		if (isTypingTarget(event.target) || document.querySelector('[data-overlay], dialog[open]')) return;

		if (isMod(event) && event.key.toLowerCase() === 'k') {
			event.preventDefault();
			event.stopImmediatePropagation();
			paletteOpen = true;
			return;
		}

		if (event.metaKey || event.ctrlKey || event.altKey) return;

		const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
		if (consumeGoChord()) {
			const dest = GO_DEST[key];
			if (dest) {
				event.preventDefault();
				event.stopImmediatePropagation();
				void goto(dest);
			}
			return;
		}

		if (key === 'c') {
			event.preventDefault();
			event.stopImmediatePropagation();
			if (calendarRoute) requestNewEvent();
			else void goto('/compose');
			return;
		}
		if (key === '/') {
			event.preventDefault();
			event.stopImmediatePropagation();
			handleDockSearch();
			return;
		}
		if (key === '?') {
			event.preventDefault();
			event.stopImmediatePropagation();
			sheetOpen = true;
			return;
		}
		if (key === '[' && !mobileViewport) {
			event.preventDefault();
			event.stopImmediatePropagation();
			collapsed = !collapsed;
			return;
		}
		if (key === 'g') {
			event.preventDefault();
			event.stopImmediatePropagation();
			armGoChord();
			return;
		}
		if (key === 'z') {
			event.preventDefault();
			event.stopImmediatePropagation();
			void runUndo();
		}
	}

	function focusSearchField() {
		mobileOpen = false;
		searchInput?.focus();
		searchInput?.scrollIntoView({ block: 'nearest' });
	}

	function handleDockSearch() {
		mobileOpen = false;
		const action = resolveSearchFocusAction({
			pathname: $page.url.pathname,
			mobileViewport
		});
		if (action === 'mailbox') {
			requestSearchFocus();
			return;
		}
		if (action === 'inbox-then-mailbox') {
			requestSearchFocus();
			void goto('/inbox');
			return;
		}
		focusSearchField();
	}

	setShellContext({
		openNav: () => (mobileOpen = true),
		focusSearch: handleDockSearch,
		logout
	});

	async function logout(all = false) {
		await prepareAccountChange();
		try {
			await disablePushForCurrentAccount();
		} catch (error) {
			console.warn('Could not fully remove the push subscription during logout', error);
		}
		const response = await fetch(`/api/auth/login${all ? '?all=1' : ''}`, { method: 'DELETE' });
		await requireOk(response);
		const body = await response.json();
		await finishAccountChange(body.user?.id ?? null);
	}
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<link rel="preconnect" href="https://fonts.googleapis.com" />
	<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="anonymous" />
	<link
		href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600&display=swap"
		rel="stylesheet"
	/>
</svelte:head>

<svelte:window onkeydowncapture={onWindowKeydown} />

{#if showShell}
	<div
		class="app-shell"
		class:has-dock={!hideDock}
		class:mailbox-mobile={mailboxRoute}
		class:hub-mobile={hubRoute}
		class:compose-mobile={composing}
		class:mail-mobile={mailRoute}
		class:calendar-route={calendarRoute}
		class:hide-topbar-mobile={hideMobileTopbar}
		class:hide-topbar={hideAllTopbar}
		data-collapsed={collapsed}
	>
		<Sidebar
			user={data.user!}
			accounts={data.accounts}
			counts={data.counts}
			labels={data.labels}
			domains={data.domains}
			activeDomainId={data.activeDomainId}
			isAdmin={data.user!.is_admin}
			bind:collapsed
			bind:mobileOpen
			{mobileViewport}
			onLogout={logout}
		/>

		<div class="app-content" inert={mobileViewport && mobileOpen}>
			<Topbar
				user={data.user!}
				accounts={data.accounts}
				bind:searchInput
				onToggleNav={() => { if (mobileViewport) mobileOpen = !mobileOpen; else collapsed = !collapsed; }}
				onLogout={logout}
			/>

			<main class="app-main">
				{@render children()}
			</main>
		</div>

		{#if !hideDock}
			<MobileDock
				menuOpen={mobileOpen}
				onOpenMenu={() => (mobileOpen = !mobileOpen)}
				onSearch={handleDockSearch}
				hideSearch={hideHubSearch}
			/>
		{/if}

		<CommandPalette bind:open={paletteOpen} onSearch={handleDockSearch} />
		<ShortcutSheet bind:open={sheetOpen} />
		<UndoToast />
	</div>
{:else}
	{#if data.user && $page.url.pathname === '/onboarding'}
		<div class="onboarding-account"><AccountSwitcher user={data.user} accounts={data.accounts} onLogout={logout} /></div>
	{/if}
	{@render children()}
{/if}

<dialog bind:this={accountChangeDialog} class="account-changed" aria-label="Account changed" oncancel={(event) => event.preventDefault()}>
	<h2>Your active account changed</h2><p>Reload to continue with the account selected in another tab. Unsaved edits stay here until you reload.</p><button type="button" class="btn-primary" onclick={() => { window.location.href = '/inbox'; }}>Reload account</button>
</dialog>

<style>
	.onboarding-account { max-width: 22rem; margin: 1rem auto 0; padding: 0 1rem; }
	.account-changed { width: min(25rem, calc(100vw - 2rem)); margin: auto; padding: 1.5rem; border: 1px solid var(--color-line); border-radius: 18px; background: var(--color-surface); color: var(--color-text); box-shadow: var(--mat-float); }
	.account-changed::backdrop { background: rgb(0 0 0 / 40%); backdrop-filter: blur(4px); }
	.account-changed h2 { font-size: 1.125rem; font-weight: 600; }
	.account-changed p { margin: 0.75rem 0 1.25rem; font-size: 0.875rem; color: var(--color-text-secondary); line-height: 1.6; }
</style>
