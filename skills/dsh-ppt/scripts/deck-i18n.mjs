/**
 * deck-i18n.mjs —— 100% 版式无损翻译提取与双语化引擎。
 */
import { cleanStr } from './deck-utils.mjs'

const trimSafe = (s, max) => { const t = cleanStr(s); return t.length <= max ? t : t.slice(0, Math.max(4, max - 1)).trim() + '…' }
function combineBilingual(orig, trans, sep = ' / ', maxTotal = 160) {
  const a = cleanStr(orig), b = cleanStr(trans)
  if (!b) return a
  if (!a || a.toLowerCase() === b.toLowerCase()) return b
  const joined = `${a}${sep}${b}`
  if (joined.length <= maxTotal) return joined
  const half = Math.max(12, Math.floor((maxTotal - sep.length) / 2))
  return `${trimSafe(a, half)}${sep}${trimSafe(b, half)}`
}

const SLIDE_TEXT_KEYS = ['kicker', 'title', 'subtitle', 'text', 'takeaway', 'source', 'notes']
const ITEM_TEXT_KEYS = ['tag', 'title', 'text', 'delta']
const FIELD_LIMITS = [['kicker', 64, ' · '], ['title', 76, ' · '], ['subtitle', 130, ' / '], ['text', 180, ' / '], ['takeaway', 150, ' / '], ['source', 110, ' / '], ['notes', 2000, '\n\n']]
const ITEM_LIMITS = [['tag', 36, ' · '], ['title', 54, ' / '], ['text', 110, ' / '], ['delta', 40, ' / ']]

export function extractTranslationBundle(manifest) {
  const slides = Array.isArray(manifest?.slides) ? manifest.slides : []
  return {
    schemaVersion: 1, deckTitle: String(manifest?.title || ''), sourceLanguage: String(manifest?.language || 'zh'), slideCount: slides.length,
    slides: slides.map((s, idx) => {
      const fields = {}
      for (const k of SLIDE_TEXT_KEYS) if (typeof s[k] === 'string' && s[k].trim()) fields[k] = s[k]
      if (s.bullets?.length) fields.bullets = [...s.bullets]
      if (s.items?.length) {
        fields.items = s.items.map((it) => {
          const out = {}
          for (const k of ITEM_TEXT_KEYS) if (typeof it?.[k] === 'string' && it[k].trim()) out[k] = it[k]
          if (it?.bullets?.length) out.bullets = [...it.bullets]
          return out
        })
      }
      if (s.rows?.length) fields.rows = s.rows.map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? '')) : [String(r ?? '')]))
      return { slide: idx + 1, id: s.id, layout: s.layout || 'bullets', fields }
    }),
  }
}

export function applyTranslationBundle(manifest, translations, options = {}) {
  if (!manifest || !Array.isArray(manifest.slides)) throw new Error('dsh-ppt：applyTranslationBundle 需要有效的工程 manifest')
  const mode = String(options.mode || 'replace').toLowerCase() === 'bilingual' ? 'bilingual' : 'replace'
  const next = structuredClone(manifest)
  const slideEntries = Array.isArray(translations) ? translations : Array.isArray(translations?.slides) ? translations.slides : []
  if (translations && !Array.isArray(translations) && typeof translations.deckTitle === 'string' && translations.deckTitle.trim()) {
    next.title = mode === 'bilingual' ? combineBilingual(next.title, translations.deckTitle, ' · ', 110) : cleanStr(translations.deckTitle)
  }
  const resolveField = (orig, tr, max = 160, sep = ' / ') => (typeof tr !== 'string' || !tr.trim() ? orig : mode === 'bilingual' ? combineBilingual(orig, tr, sep, max) : tr)

  slideEntries.forEach((entry, i) => {
    if (!entry || typeof entry !== 'object') return
    let idx = typeof entry.id === 'string' ? next.slides.findIndex((s) => s.id === entry.id) : -1
    if (idx < 0 && Number.isInteger(entry.slide) && entry.slide >= 1 && entry.slide <= next.slides.length) idx = entry.slide - 1
    if (idx < 0 && i < next.slides.length) idx = i
    if (idx < 0) return

    const slide = next.slides[idx], f = entry.fields && typeof entry.fields === 'object' ? entry.fields : entry
    for (const [k, max, sep] of FIELD_LIMITS) if (typeof f[k] === 'string') slide[k] = resolveField(slide[k], f[k], max, sep)
    if (Array.isArray(f.bullets) && Array.isArray(slide.bullets)) slide.bullets = slide.bullets.map((o, bi) => resolveField(o, f.bullets[bi], 120))
    if (Array.isArray(f.items) && Array.isArray(slide.items)) {
      slide.items = slide.items.map((orig, ii) => {
        const patch = f.items[ii]
        if (!patch || typeof patch !== 'object') return orig
        const up = { ...orig }
        for (const [k, max, sep] of ITEM_LIMITS) if (typeof patch[k] === 'string') up[k] = resolveField(orig[k], patch[k], max, sep)
        if (Array.isArray(patch.bullets) && Array.isArray(orig.bullets)) up.bullets = orig.bullets.map((b, bi) => resolveField(b, patch.bullets[bi], 96))
        return up
      })
    }
    if (Array.isArray(f.rows) && Array.isArray(slide.rows)) {
      slide.rows = slide.rows.map((origRow, ri) => {
        const patchRow = f.rows[ri]
        if (!Array.isArray(origRow) || !Array.isArray(patchRow)) return origRow
        return origRow.map((cell, ci) => {
          const tr = patchRow[ci]
          if (typeof tr !== 'string' || !tr.trim()) return cell
          if (/^[+-]?[\d,.$¥€£%％]+$/.test(cleanStr(cell)) && cleanStr(cell) === cleanStr(tr)) return cell
          return mode === 'bilingual' ? combineBilingual(cell, tr, ' / ', 42) : tr
        })
      })
    }
  })

  if (mode === 'bilingual') next.language = 'bilingual'
  else if (options.targetLang && ['zh', 'en', 'bilingual'].includes(options.targetLang)) next.language = options.targetLang
  return next
}
