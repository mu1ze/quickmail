import { isLiveDate, isValidTimeZone, liveStatusPath, pickLiveState } from './signature-live';

export const SIGNATURE_LAYOUTS = ['plain', 'stacked', 'photo', 'logo'] as const;
export type SignatureLayout = (typeof SIGNATURE_LAYOUTS)[number];

export const SIGNATURE_SOCIALS = ['linkedin', 'x', 'github', 'instagram'] as const;
export type SignatureSocialKind = (typeof SIGNATURE_SOCIALS)[number];

/**
 * Motion applied to the signature's photo/logo image. Kept to a small, curated
 * set because the CSS is emitted verbatim into outbound mail — a fixed enum
 * means no user string ever reaches a stylesheet.
 */
export const SIGNATURE_ANIMATIONS = ['none', 'halo', 'ripple', 'float', 'shine', 'glow', 'pulse', 'wave', 'spin', 'shatter', 'dust', 'glitch', 'orbit', 'flip'] as const;
export type SignatureAnimation = (typeof SIGNATURE_ANIMATIONS)[number];

/** Background the animated images are rendered against (GIF has no soft transparency). */
export const SIGNATURE_MATTES = ['light', 'dark'] as const;
export type SignatureMatte = (typeof SIGNATURE_MATTES)[number];

export const SIGNATURE_SCRIPT_FONTS = ['vibes', 'allura', 'caveat', 'apple'] as const;
export type SignatureScriptFont = (typeof SIGNATURE_SCRIPT_FONTS)[number];

/**
 * An image rendered in the browser (animated GIF or PNG) and stored as a
 * signature asset. `key` fingerprints the inputs it was rendered from, so the
 * editor knows when it is stale.
 */
export type BakedImage = { id: string; w: number; h: number; key: string };

export type SignatureScript = { enabled: boolean; font: SignatureScriptFont; loop: boolean };

export type SignatureLive = {
	enabled: boolean;
	tz: string;
	start: number;
	end: number;
	days: number[];
	city: string;
	oooFrom: string;
	oooTo: string;
};

export type SignatureLiveImages = { available: BakedImage | null; away: BakedImage | null; ooo: BakedImage | null };

/** The baked images drawn again on the other theme's background, so the card can follow the reader's theme. */
export type SignatureOpposite = { motion: BakedImage | null; scriptImage: BakedImage | null; liveImages: SignatureLiveImages };

export type SignatureSocial = {
	kind: SignatureSocialKind;
	url: string;
};

export type SignatureConfig = {
	version: 1;
	layout: SignatureLayout;
	name: string;
	title: string;
	company: string;
	phone: string;
	website: string;
	accent: string;
	photoId: string | null;
	logoId: string | null;
	/** Motion applied to the photo/logo image (ignored by imageless layouts). */
	animation: SignatureAnimation;
	socials: SignatureSocial[];
	/** Used when layout is `plain`. */
	text: string;
	matte: SignatureMatte;
	/** The photo/logo with its animation baked into a GIF, so it moves in Gmail and Outlook too. */
	motion: BakedImage | null;
	script: SignatureScript;
	/** The name written out in a script font, revealed stroke by stroke. */
	scriptImage: BakedImage | null;
	live: SignatureLive;
	liveImages: SignatureLiveImages;
	/** `motion`, `scriptImage` and `liveImages` baked on the other theme (dark when `matte` is light). */
	opposite: SignatureOpposite;
};

export const DEFAULT_SIGNATURE_ACCENT = '#1a1a1a';
export const MAX_SIGNATURE_FIELD_LENGTH = 120;
export const MAX_SIGNATURE_URL_LENGTH = 200;
export const MAX_SIGNATURE_TEXT_LENGTH = 4000;
export const MAX_SIGNATURE_SOCIALS = 3;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ACCENT_RE = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

const SOCIAL_LABELS: Record<SignatureSocialKind, string> = {
	linkedin: 'LinkedIn',
	x: 'X',
	github: 'GitHub',
	instagram: 'Instagram'
};

export const EMPTY_SIGNATURE: SignatureConfig = {
	version: 1,
	layout: 'stacked',
	name: '',
	title: '',
	company: '',
	phone: '',
	website: '',
	accent: DEFAULT_SIGNATURE_ACCENT,
	photoId: null,
	logoId: null,
	animation: 'none',
	socials: [],
	text: '',
	matte: 'light',
	motion: null,
	script: { enabled: false, font: 'vibes', loop: false },
	scriptImage: null,
	live: { enabled: false, tz: 'UTC', start: 9 * 60, end: 17 * 60, days: [1, 2, 3, 4, 5], city: '', oooFrom: '', oooTo: '' },
	liveImages: { available: null, away: null, ooo: null },
	opposite: { motion: null, scriptImage: null, liveImages: { available: null, away: null, ooo: null } }
};

export function escapeSignatureHtml(value: string): string {
	return value
		.replaceAll('&', '&amp;')
		.replaceAll('<', '&lt;')
		.replaceAll('>', '&gt;')
		.replaceAll('"', '&quot;')
		.replaceAll("'", '&#39;');
}

function clip(value: string, max: number): string {
	return value.trim().slice(0, max);
}

export function isSignatureAssetId(value: string | null | undefined): value is string {
	return typeof value === 'string' && UUID_RE.test(value);
}

export function sanitizeAccent(value: string): string {
	const trimmed = value.trim();
	if (!ACCENT_RE.test(trimmed)) return DEFAULT_SIGNATURE_ACCENT;
	if (trimmed.length === 4) {
		const [, r, g, b] = trimmed;
		return `#${r}${r}${g}${g}${b}${b}`.toLowerCase();
	}
	return trimmed.toLowerCase();
}

export function sanitizeHttpUrl(value: string): string {
	const trimmed = clip(value, MAX_SIGNATURE_URL_LENGTH);
	if (!trimmed) return '';
	let url = trimmed;
	if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) url = `https://${url}`;
	try {
		const parsed = new URL(url);
		if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
		if (parsed.username || parsed.password) return '';
		return parsed.toString();
	} catch {
		return '';
	}
}

function sanitizeAssetId(value: unknown): string | null {
	return typeof value === 'string' && isSignatureAssetId(value) ? value : null;
}

function isLayout(value: unknown): value is SignatureLayout {
	return typeof value === 'string' && (SIGNATURE_LAYOUTS as readonly string[]).includes(value);
}

function isSocialKind(value: unknown): value is SignatureSocialKind {
	return typeof value === 'string' && (SIGNATURE_SOCIALS as readonly string[]).includes(value);
}

function isAnimation(value: unknown): value is SignatureAnimation {
	return typeof value === 'string' && (SIGNATURE_ANIMATIONS as readonly string[]).includes(value);
}

function sanitizeBaked(value: unknown): BakedImage | null {
	if (!value || typeof value !== 'object') return null;
	const raw = value as Partial<BakedImage>;
	if (!isSignatureAssetId(raw.id ?? null)) return null;
	const w = Math.round(Number(raw.w));
	const h = Math.round(Number(raw.h));
	if (!(w > 0 && w <= 600 && h > 0 && h <= 300)) return null;
	const key = typeof raw.key === 'string' ? raw.key.slice(0, 200) : '';
	return { id: raw.id as string, w, h, key };
}

function sanitizeMinutes(value: unknown, fallback: number): number {
	const n = Math.round(Number(value));
	return Number.isFinite(n) && n >= 0 && n <= 1440 ? n - (n % 15) : fallback;
}

function sanitizeLive(input: Partial<SignatureLive> | undefined): SignatureLive {
	const base = EMPTY_SIGNATURE.live;
	const days = Array.isArray(input?.days)
		? [...new Set(input.days.map(Number).filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))].sort()
		: base.days;
	const tz = typeof input?.tz === 'string' && isValidTimeZone(input.tz) ? input.tz : base.tz;
	let oooFrom = typeof input?.oooFrom === 'string' && isLiveDate(input.oooFrom) ? input.oooFrom : '';
	let oooTo = typeof input?.oooTo === 'string' && isLiveDate(input.oooTo) ? input.oooTo : '';
	if (!oooFrom || !oooTo || oooFrom > oooTo) oooFrom = oooTo = '';
	return {
		enabled: input?.enabled === true,
		tz,
		start: sanitizeMinutes(input?.start, base.start),
		end: sanitizeMinutes(input?.end, base.end),
		days,
		city: clip(typeof input?.city === 'string' ? input.city : '', 40),
		oooFrom,
		oooTo
	};
}

function sanitizeLiveImages(input: Partial<SignatureLiveImages> | undefined): SignatureLiveImages {
	return { available: sanitizeBaked(input?.available), away: sanitizeBaked(input?.away), ooo: sanitizeBaked(input?.ooo) };
}

export function sanitizeSignatureConfig(input: Partial<SignatureConfig> | null | undefined): SignatureConfig {
	const socials: SignatureSocial[] = [];
	if (Array.isArray(input?.socials)) {
		for (const entry of input.socials) {
			if (!entry || !isSocialKind(entry.kind)) continue;
			const url = sanitizeHttpUrl(entry.url ?? '');
			if (!url) continue;
			if (socials.some((social) => social.kind === entry.kind)) continue;
			socials.push({ kind: entry.kind, url });
			if (socials.length >= MAX_SIGNATURE_SOCIALS) break;
		}
	}

	return {
		version: 1,
		layout: isLayout(input?.layout) ? input.layout : 'stacked',
		name: clip(input?.name ?? '', MAX_SIGNATURE_FIELD_LENGTH),
		title: clip(input?.title ?? '', MAX_SIGNATURE_FIELD_LENGTH),
		company: clip(input?.company ?? '', MAX_SIGNATURE_FIELD_LENGTH),
		phone: clip(input?.phone ?? '', MAX_SIGNATURE_FIELD_LENGTH),
		website: sanitizeHttpUrl(input?.website ?? ''),
		accent: sanitizeAccent(input?.accent ?? ''),
		photoId: sanitizeAssetId(input?.photoId),
		logoId: sanitizeAssetId(input?.logoId),
		animation: isAnimation(input?.animation) ? input.animation : 'none',
		socials,
		text: (input?.text ?? '').replace(/\r\n?/g, '\n').trimEnd().slice(0, MAX_SIGNATURE_TEXT_LENGTH).trim(),
		matte: input?.matte === 'dark' ? 'dark' : 'light',
		motion: sanitizeBaked(input?.motion),
		script: {
			enabled: input?.script?.enabled === true,
			font: (SIGNATURE_SCRIPT_FONTS as readonly string[]).includes(input?.script?.font ?? '')
				? (input!.script!.font as SignatureScriptFont)
				: 'vibes',
			loop: input?.script?.loop === true
		},
		scriptImage: sanitizeBaked(input?.scriptImage),
		live: sanitizeLive(input?.live),
		liveImages: sanitizeLiveImages(input?.liveImages),
		opposite: {
			motion: sanitizeBaked(input?.opposite?.motion),
			scriptImage: sanitizeBaked(input?.opposite?.scriptImage),
			liveImages: sanitizeLiveImages(input?.opposite?.liveImages)
		}
	};
}

export function isSignatureEmpty(config: SignatureConfig): boolean {
	if (config.layout === 'plain') return !config.text;
	return (
		!config.name &&
		!config.title &&
		!config.company &&
		!config.phone &&
		!config.website &&
		!config.photoId &&
		!config.logoId &&
		config.socials.length === 0 &&
		!config.text
	);
}

/** Stored form: compact JSON for templates, raw text for a plain-only sign-off. */
export function serializeSignatureConfig(config: Partial<SignatureConfig>): string {
	const sanitized = sanitizeSignatureConfig(config);
	if (isSignatureEmpty(sanitized)) return '';
	if (sanitized.layout === 'plain' && !hasStructuredFields(sanitized)) {
		return sanitized.text;
	}
	return JSON.stringify(sanitized);
}

function hasStructuredFields(config: SignatureConfig): boolean {
	return Boolean(
		config.name ||
			config.title ||
			config.company ||
			config.phone ||
			config.website ||
			config.photoId ||
			config.logoId ||
			config.socials.length > 0
	);
}

export function looksLikeSignatureJson(value: string): boolean {
	const trimmed = value.trim();
	return trimmed.startsWith('{') && trimmed.endsWith('}');
}

export function parseSignatureConfig(raw: string | null | undefined): SignatureConfig {
	const trimmed = (raw ?? '').trim();
	if (!trimmed) return { ...EMPTY_SIGNATURE };
	if (looksLikeSignatureJson(trimmed)) {
		try {
			const parsed = JSON.parse(trimmed) as Partial<SignatureConfig>;
			if (parsed && (parsed.version === 1 || isLayout(parsed.layout))) {
				return sanitizeSignatureConfig(parsed);
			}
		} catch {
			/* fall through to plain text */
		}
	}
	return sanitizeSignatureConfig({ ...EMPTY_SIGNATURE, layout: 'plain', text: trimmed });
}

export function signatureAssetUrl(origin: string, assetId: string): string {
	const base = origin.replace(/\/$/, '');
	return `${base}/s/${assetId}`;
}

/**
 * Card and text colours per theme. `bg` is also the matte the baked GIFs are
 * painted on, so images and card are always the same colour.
 */
export const SIGNATURE_THEMES: Record<SignatureMatte, { bg: string; text: string; sep: string; fallbackInk: string }> = {
	light: { bg: '#ffffff', text: '#555555', sep: '#888888', fallbackInk: '#1a1a1a' },
	dark: { bg: '#1f1f1f', text: '#c4c4c4', sep: '#8a8a8a', fallbackInk: '#f2f2f2' }
};

export function oppositeMatte(matte: SignatureMatte): SignatureMatte {
	return matte === 'light' ? 'dark' : 'light';
}

function luminance(hex: string): number {
	const n = parseInt(hex.slice(1), 16);
	const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map((v) => {
		const c = v / 255;
		return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
	});
	return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The accent when it reads on this theme's card, otherwise a neutral ink (a near-black accent on a dark card). */
export function inkFor(accent: string, theme: SignatureMatte): string {
	const safe = sanitizeAccent(accent);
	const t = SIGNATURE_THEMES[theme];
	const [hi, lo] = [luminance(safe), luminance(t.bg)].sort((a, b) => b - a);
	return (hi + 0.05) / (lo + 0.05) >= 3 ? safe : t.fallbackInk;
}

type Look = { theme: SignatureMatte; ink: string; text: string; sep: string };

function lookFor(accent: string, theme: SignatureMatte): Look {
	const t = SIGNATURE_THEMES[theme];
	return { theme, ink: inkFor(accent, theme), text: t.text, sep: t.sep };
}

function linkStyle(ink: string): string {
	return `color:${ink};text-decoration:none;`;
}

function fontStack(): string {
	return "Arial, Helvetica, sans-serif";
}

function displayHost(url: string): string {
	try {
		const parsed = new URL(url);
		return parsed.host + (parsed.pathname === '/' ? '' : parsed.pathname.replace(/\/$/, ''));
	} catch {
		return url.replace(/^https?:\/\//, '');
	}
}

/** Typed details. The qm-sig-* classes let the theme style recolour them for the other theme. */
function detailsHtml(config: SignatureConfig, look: Look): string {
	const font = fontStack();
	const link = `class="qm-sig-ink" style="${linkStyle(look.ink)}"`;
	const rows: string[] = [];

	if (config.name) {
		rows.push(
			`<div class="qm-sig-ink" style="font-family:${font};font-size:15px;line-height:20px;font-weight:bold;color:${look.ink};">${escapeSignatureHtml(config.name)}</div>`
		);
	}

	const role = [config.title, config.company].filter(Boolean).join(' · ');
	if (role) {
		rows.push(
			`<div class="qm-sig-text" style="font-family:${font};font-size:13px;line-height:18px;color:${look.text};">${escapeSignatureHtml(role)}</div>`
		);
	}

	if (config.phone) {
		const tel = config.phone.replace(/[^\d+]/g, '');
		rows.push(
			`<div style="font-family:${font};font-size:13px;line-height:18px;"><a href="tel:${escapeSignatureHtml(tel)}" ${link}>${escapeSignatureHtml(config.phone)}</a></div>`
		);
	}

	if (config.website) {
		rows.push(
			`<div style="font-family:${font};font-size:13px;line-height:18px;"><a href="${escapeSignatureHtml(config.website)}" ${link}>${escapeSignatureHtml(displayHost(config.website))}</a></div>`
		);
	}

	if (config.socials.length > 0) {
		const links = config.socials
			.map((social) => `<a href="${escapeSignatureHtml(social.url)}" ${link}>${escapeSignatureHtml(SOCIAL_LABELS[social.kind])}</a>`)
			.join(`<span class="qm-sig-sep" style="font-family:${font};font-size:13px;color:${look.sep};"> · </span>`);
		rows.push(`<div style="font-family:${font};font-size:13px;line-height:18px;">${links}</div>`);
	}

	return rows.join('');
}

function detailsText(config: SignatureConfig): string {
	const lines: string[] = [];
	if (config.name) lines.push(config.name);
	const role = [config.title, config.company].filter(Boolean).join(' · ');
	if (role) lines.push(role);
	if (config.phone) lines.push(config.phone);
	if (config.website) lines.push(config.website);
	for (const social of config.socials) {
		lines.push(`${SOCIAL_LABELS[social.kind]}: ${social.url}`);
	}
	return lines.join('\n');
}

function wrapTable(inner: string): string {
	return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;font-family:${fontStack()};"><tbody>${inner}</tbody></table>`;
}

/**
 * The whole signature as one solid block in the theme's colour, so text and the
 * matte of every baked image always sit on the same background.
 */
function card(inner: string, theme: SignatureMatte, scope: string): string {
	const bg = SIGNATURE_THEMES[theme].bg;
	const cls = scope ? `qm-sig-card ${scope}` : 'qm-sig-card';
	return `<table role="presentation" class="${cls}" cellpadding="0" cellspacing="0" border="0" bgcolor="${bg}" style="border-collapse:separate;background-color:${bg};border-radius:10px;font-family:${fontStack()};"><tbody><tr><td style="padding:14px 16px;">${inner}</td></tr></tbody></table>`;
}

/**
 * Switches the card to the other theme when the reader's mail app says it is
 * using it (Apple Mail, iOS Mail, Outlook for Mac/iOS, Thunderbird…). Apps
 * that ignore this keep the card as sent. Inputs are a fixed enum and
 * validated hex colours, so no user string reaches the stylesheet.
 */
function themeStyle(scope: string, other: Look): string {
	const show = '{display:block!important;max-height:none!important;overflow:visible!important}';
	const swap = (prefix: string) => `${prefix}.${scope} .qm-sig-p{display:none!important}${prefix}.${scope} .qm-sig-o${show}`;
	const rules =
		`.${scope}{background-color:${SIGNATURE_THEMES[other.theme].bg}!important}` +
		`.${scope} .qm-sig-ink{color:${other.ink}!important}` +
		`.${scope} .qm-sig-text{color:${other.text}!important}` +
		`.${scope} .qm-sig-sep{color:${other.sep}!important}` +
		swap('');
	// Outlook.com darkens the card itself and marks it; follow it so the images match.
	const outlook = other.theme === 'dark' ? swap('[data-ogsb]') : '';
	return `<style>@media (prefers-color-scheme:${other.theme}){${rules}}${outlook}</style>`;
}

/** Keyframe bodies per preset. `ACCENT` is swapped for the sanitized accent hex. */
const ANIMATION_KEYFRAMES: Record<Exclude<SignatureAnimation, 'none'>, string> = {
	halo: 'to{transform:rotate(360deg)}',
	ripple: '0%,100%{transform:scale(1)}50%{transform:scale(1.05)}',
	shine: '0%,100%{filter:brightness(1)}50%{filter:brightness(1.12)}',
	float: '0%,100%{transform:translateY(0)}50%{transform:translateY(-6px)}',
	pulse: '0%,100%{transform:scale(1)}50%{transform:scale(1.08)}',
	spin: 'to{transform:rotate(360deg)}',
	wave: '0%,100%{transform:rotate(-7deg)}50%{transform:rotate(7deg)}',
	glow: '0%,100%{filter:drop-shadow(0 0 0 rgba(0,0,0,0))}50%{filter:drop-shadow(0 0 6px ACCENT)}',
	// One <img> cannot be cut into pieces in CSS, so these approximate the baked effect.
	shatter: '0%,55%,100%{transform:scale(1) rotate(0);opacity:1}78%{transform:scale(1.18) rotate(8deg);opacity:0}',
	dust: '0%,55%,100%{transform:translateX(0);opacity:1;filter:blur(0)}78%{transform:translateX(8px);opacity:0;filter:blur(3px)}',
	glitch:
		'0%,84%,100%{transform:translateX(0);filter:none}86%{transform:translateX(-3px);filter:hue-rotate(90deg)}90%{transform:translateX(3px);filter:hue-rotate(-90deg)}94%{transform:translateX(-1px);filter:none}',
	orbit:
		'0%,100%{transform:translate(3px,0)}25%{transform:translate(0,3px)}50%{transform:translate(-3px,0)}75%{transform:translate(0,-3px)}',
	flip: '0%,55%{transform:rotateY(0)}100%{transform:rotateY(360deg)}'
};

/** Timing/easing per preset, appended after the shared `NAME` animation name. */
const ANIMATION_TIMING: Record<Exclude<SignatureAnimation, 'none'>, string> = {
	halo: '8s linear infinite;transform-origin:center',
	ripple: '2.4s ease-in-out infinite',
	shine: '3s ease-in-out infinite',
	float: '3s ease-in-out infinite',
	pulse: '2.4s ease-in-out infinite',
	spin: '6s linear infinite;transform-origin:center',
	wave: '2.6s ease-in-out infinite;transform-origin:center',
	glow: '2.8s ease-in-out infinite',
	shatter: '3.4s ease-in-out infinite',
	dust: '3.6s ease-in-out infinite',
	glitch: '3.2s steps(1,end) infinite',
	orbit: '4s linear infinite',
	flip: '3.6s ease-in-out infinite'
};

/**
 * Motion for a signature image. Inputs are trusted: `animation` is a fixed enum,
 * `assetId` is a validated UUID, and `accent` is a validated hex colour — so the
 * emitted CSS carries no user-controlled strings. A `prefers-reduced-motion`
 * guard keeps it still for readers who ask for that. Returns an empty style and
 * class for `none` so imageless/static signatures are byte-for-byte unchanged.
 */
function buildImageAnimation(
	animation: SignatureAnimation,
	assetId: string,
	accent: string
): { style: string; className: string } {
	if (animation === 'none') return { style: '', className: '' };
	const className = `qm-sig-${animation}-${assetId.slice(0, 8)}`;
	const keyframesName = `${className}-kf`;
	const keyframes = ANIMATION_KEYFRAMES[animation].replaceAll('ACCENT', accent);
	const timing = ANIMATION_TIMING[animation];
	const style =
		`<style>@keyframes ${keyframesName}{${keyframes}}` +
		`.${className}{animation:${keyframesName} ${timing};will-change:transform}` +
		`@media (prefers-reduced-motion:reduce){.${className}{animation:none}}</style>`;
	return { style, className };
}

export type CompileOptions = {
	/** Where each asset is served from; the editor maps unsaved renders to local blob URLs. */
	assetUrl?: (assetId: string) => string;
	/** Show the live badge for `now` directly instead of linking the server endpoint. */
	preview?: boolean;
	now?: Date;
	/** Render the card as a reader on this theme sees it, with no theme switching. */
	theme?: SignatureMatte;
};

type Render = {
	resolve: (id: string) => string;
	origin: string;
	options: CompileOptions;
	look: Look;
	/** Emit both image sets and let the reader's theme choose. */
	adaptive: boolean;
	/** Non-adaptive preview of the other theme: show the opposite images. */
	flip: boolean;
};

type Shot = { image: BakedImage; url: string };

function bakedImg(image: BakedImage, url: string, alt: string): string {
	return `<img src="${escapeSignatureHtml(url)}" width="${image.w}" height="${image.h}" alt="${escapeSignatureHtml(alt)}" style="display:block;border:0;width:${image.w}px;height:${image.h}px;">`;
}

function shot(image: BakedImage | null, r: Render): Shot | null {
	return image ? { image, url: r.resolve(image.id) } : null;
}

/** One baked image, with its other-theme twin hidden until the theme style reveals it. */
function variant(primary: Shot, opposite: Shot | null, alt: string, r: Render): string {
	if (!r.adaptive) {
		const pick = r.flip && opposite ? opposite : primary;
		return bakedImg(pick.image, pick.url, alt);
	}
	const main = bakedImg(primary.image, primary.url, alt);
	if (!opposite) return main;
	return (
		`<div class="qm-sig-p">${main}</div>` +
		`<div class="qm-sig-o" style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${bakedImg(opposite.image, opposite.url, alt)}</div>`
	);
}

/** The rendered name, the typed details, then the live badge. */
function detailsBlock(config: SignatureConfig, r: Render): string {
	const parts: string[] = [];
	const script = config.script.enabled ? shot(config.scriptImage, r) : null;
	if (script) {
		parts.push(`<div style="padding-bottom:4px;">${variant(script, shot(config.opposite.scriptImage, r), config.name || 'Signature', r)}</div>`);
	}
	parts.push(detailsHtml(config, r.look));
	const live = liveBadge(config, r);
	if (live) parts.push(`<div style="padding-top:8px;">${live}</div>`);
	return parts.join('');
}

function liveShot(config: SignatureConfig, images: SignatureLiveImages, r: Render): Shot | null {
	const { live } = config;
	if (!images.available || !images.away) return null;
	const hasOoo = Boolean(images.ooo && live.oooFrom && live.oooTo);
	if (r.options.preview) {
		const state = pickLiveState(r.options.now ?? new Date(), live, hasOoo);
		const image = (state === 'ooo' ? images.ooo : images[state]) ?? images.away;
		return { image, url: r.resolve(image.id) };
	}
	if (!r.origin) return null;
	const path = liveStatusPath({ available: images.available.id, away: images.away.id, ooo: hasOoo ? images.ooo!.id : null }, live);
	// Every state is rendered at the same size, so the layout never shifts between opens.
	return { image: images.available, url: `${r.origin.replace(/\/$/, '')}${path}` };
}

function liveBadge(config: SignatureConfig, r: Render): string {
	if (!config.live.enabled) return '';
	const primary = liveShot(config, config.liveImages, r);
	if (!primary) return '';
	return variant(primary, liveShot(config, config.opposite.liveImages, r), 'Availability', r);
}

export function compileSignature(
	config: Partial<SignatureConfig>,
	origin = '',
	options: CompileOptions = {}
): { html: string; text: string } {
	const sanitized = sanitizeSignatureConfig(config);
	if (isSignatureEmpty(sanitized)) return { html: '', text: '' };

	if (sanitized.layout === 'plain') {
		const text = sanitized.text;
		return { html: escapeSignatureHtml(text).replaceAll('\n', '<br>\n'), text };
	}

	const resolve = options.assetUrl ?? ((id: string) => (origin ? signatureAssetUrl(origin, id) : ''));
	const fallback = sanitized.matte;
	const shown = options.theme ?? fallback;
	const r: Render = {
		resolve,
		origin,
		options,
		look: lookFor(sanitized.accent, shown),
		adaptive: !options.theme,
		flip: shown !== fallback
	};
	const details = detailsBlock(sanitized, r);
	const text = detailsText(sanitized);

	const photoUrl =
		sanitized.layout === 'photo' && sanitized.photoId ? resolve(sanitized.photoId) : '';
	const logoUrl =
		sanitized.layout === 'logo' && sanitized.logoId ? resolve(sanitized.logoId) : '';
	// A baked animation replaces the still image; CSS motion is only a fallback for older signatures.
	const motion = sanitized.animation !== 'none' ? shot(sanitized.motion, r) : null;
	const motionHtml = motion ? variant(motion, shot(sanitized.opposite.motion, r), '', r) : '';

	// A photo/logo can stand on its own — an animated mark is a valid sign-off
	// with no words. Only bail when there is neither an image nor any detail.
	if (!details && !photoUrl && !logoUrl) return { html: '', text: '' };

	let body = details;
	let css = '';
	if (photoUrl) {
		const detailsCell = details ? `<td valign="top">${details}</td>` : '';
		const pad = details ? 'padding-right:14px;' : '';
		let image = motionHtml;
		if (!motion) {
			const anim = buildImageAnimation(sanitized.animation, sanitized.photoId as string, sanitized.accent);
			css = anim.style;
			const classAttr = anim.className ? ` class="${anim.className}"` : '';
			image = `<img${classAttr} src="${escapeSignatureHtml(photoUrl)}" width="72" height="72" alt="" style="display:block;border:0;width:72px;height:72px;object-fit:cover;">`;
		}
		body = wrapTable(`<tr><td valign="top" style="${pad}">${image}</td>${detailsCell}</tr>`);
	} else if (logoUrl) {
		const detailsRow = details ? `<tr><td>${details}</td></tr>` : '';
		const pad = details ? 'padding-bottom:10px;' : '';
		let image = motionHtml;
		if (!motion) {
			const anim = buildImageAnimation(sanitized.animation, sanitized.logoId as string, sanitized.accent);
			css = anim.style;
			const classAttr = anim.className ? ` class="${anim.className}"` : '';
			image = `<img${classAttr} src="${escapeSignatureHtml(logoUrl)}" alt="" height="36" style="display:block;border:0;max-height:36px;height:36px;width:auto;">`;
		}
		body = wrapTable(`<tr><td style="${pad}">${image}</td></tr>${detailsRow}`);
	}

	if (!r.adaptive) return { html: css + card(body, shown, ''), text };
	// Scoped per theme and accent, so two signatures on one page never restyle each other.
	const scope = `qm-sig-${fallback}-${sanitized.accent.slice(1)}`;
	const theme = themeStyle(scope, lookFor(sanitized.accent, oppositeMatte(fallback)));
	return { html: css + theme + card(body, fallback, scope), text };
}
