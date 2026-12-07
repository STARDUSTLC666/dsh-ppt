export const PPT_OUTPUT_DIR_ENV = 'DSH_PPT_OUTPUT_DIR';
export const DEFAULT_MAX_SLIDES = 60;
export const ALLOWED_THEME_IDS = [
    'swiss', 'velvet', 'data', 'soft', 'bold', 'consulting', 'cobalt-cream', 'exec-jilan',
    'exec-palace', 'academic', 'editorial-forest', 'cartesian', 'course-sage', 'linear-dark',
    'keynote-light', 'financial-ft', 'medical-clean', 'luxury-noir', 'bcg-emerald',
    'economist-brief', 'venture-daylight', 'stripe-craft', 'aurora-stage', 'obsidian-amber',
];
export const ALLOWED_CHROME_STYLES = [
    'consulting-classic', 'keynote-spatial', 'editorial-folio',
    'saas-bento', 'academic-minimal', 'gov-ceremonial',
];
/** 解析并校验插件行配置。本插件无必填项，空配置永远可用。 */
export function resolvePptConfig(config) {
    if (config !== undefined && config !== null && (typeof config !== 'object' || Array.isArray(config))) {
        throw new Error('dsh-ppt 配置必须是对象。');
    }
    const raw = config ?? {};
    for (const key of ['outputDir', 'defaultTheme', 'defaultLang']) {
        if (raw[key] !== undefined && typeof raw[key] !== 'string')
            throw new Error(`${key} 必须是字符串。`);
    }
    const outputDir = (raw.outputDir ?? '').trim() || (process.env[PPT_OUTPUT_DIR_ENV] ?? '').trim();
    const defaultTheme = (raw.defaultTheme ?? '').trim();
    const defaultLang = (raw.defaultLang ?? '').trim();
    if (defaultTheme && defaultTheme !== 'auto' && !ALLOWED_THEME_IDS.includes(defaultTheme)) {
        throw new Error('defaultTheme 只支持 auto 或内置主题（' + ALLOWED_THEME_IDS.join(' / ') + '）。');
    }
    if (defaultLang && !['zh', 'en', 'bilingual'].includes(defaultLang)) {
        throw new Error('defaultLang 只支持 zh / en / bilingual。');
    }
    let maxSlides = DEFAULT_MAX_SLIDES;
    if (raw.maxSlides !== undefined) {
        if (typeof raw.maxSlides !== 'number' || !Number.isInteger(raw.maxSlides) || raw.maxSlides < 3 || raw.maxSlides > 120) {
            throw new Error('maxSlides 必须是 3–120 的整数。');
        }
        maxSlides = raw.maxSlides;
    }
    return { outputDir, maxSlides, defaultTheme, defaultLang };
}
export function clampInt(value, fallback, min, max) {
    const n = typeof value === 'number' ? Math.trunc(value) : fallback;
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}
