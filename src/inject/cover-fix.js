// React-safe CSS fallback for missing cover art in VK's player bar and lyrics drawer.
// Never inserts or removes DOM nodes: only sets background-image on the square placeholder box
// and dims its music-note SVG while a synthetic or non-VK-hosted track is playing.

import { isProxyCoverUrl } from '../core/covers.js'
import { unmarked } from '../core/mark.js'

const VK_COVER_HOST = /\.(?:vkuserphoto\.ru|userapi\.com)\//i
const SYNTH_OWNER = -1999999999
const DEBOUNCE_MS = 250
const POLL_MS = 700

const CONTROL_LABEL_RE = /пауз|воспроиз|след|пред|перемеш|повтор|добав|удалить|нравит|дизлайк|текст|подел|трансл|громк|звук|закрыть|ещё|меню|pause|play|next|prev|shuffle|repeat|like|dislike|add|remove|lyric|share|broadcast|volume|mute|close|more|menu/i
const COVER_LABEL_RE = /обложк|cover|альбом|album/i

function isCircular(el, rect, win) {
    const raw = String(win.getComputedStyle?.(el)?.borderTopLeftRadius || '0').trim()
    if (!raw) return false
    const val = parseFloat(raw)
    if (!Number.isFinite(val) || val <= 0) return false
    if (raw.includes('%')) return val >= 45
    return val >= Math.min(rect.width, rect.height) * 0.45
}

function hasBoxStyle(el, win) {
    const cs = win.getComputedStyle?.(el)
    if (!cs) return false
    const bg = String(cs.backgroundColor || '').trim().toLowerCase()
    if (bg && bg !== 'transparent' && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'rgba(0,0,0,0)') return true
    if (parseFloat(String(cs.borderTopLeftRadius || '0')) > 0) return true
    if (parseFloat(String(cs.borderTopWidth || '0')) > 0) return true
    return false
}

export function findPlaceholderBox(titleEl, { win = window, artist = '' } = {}) {
    if (!titleEl) return null
    const doc = win.document
    const titleRect = titleEl.getBoundingClientRect()
    if (!titleRect || titleRect.width <= 0 || titleRect.height <= 0) return null

    const artistLower = typeof artist === 'string' ? artist.trim().toLowerCase() : ''

    const isCoverSlotRect = rect =>
        rect &&
        rect.width >= 32 &&
        rect.width <= 120 &&
        rect.height >= 32 &&
        rect.height <= 120 &&
        Math.abs(rect.width - rect.height) <= 10 &&
        rect.right <= titleRect.left + 16 &&
        titleRect.left - rect.right <= 56 &&
        rect.bottom >= titleRect.top - 12 &&
        rect.top <= titleRect.bottom + 36

    const isControlButton = el => {
        const btn = el.closest?.('button, [role="button"]')
        if (!btn || btn.contains(titleEl)) return false
        const label = `${btn.getAttribute?.('aria-label') || ''} ${btn.getAttribute?.('title') || ''} ${btn.getAttribute?.('data-testid') || ''}`
        if (COVER_LABEL_RE.test(label)) return false
        if (CONTROL_LABEL_RE.test(label)) return true
        const bRect = btn.getBoundingClientRect()
        if (bRect && bRect.width > 0 && bRect.height > 0 && isCircular(btn, bRect, win)) return true
        return false
    }

    const inValidContext = row => {
        if (artistLower && row.textContent && row.textContent.toLowerCase().includes(artistLower)) return true
        for (let el = row, k = 0; el && k < 14; el = el.parentElement, k++) {
            const tag = el.tagName
            if (tag === 'HEADER' || tag === 'FOOTER' || el.getAttribute?.('role') === 'dialog') return true
            const cls = String(el.getAttribute?.('class') || '')
            if (/player|lyrics|audio_page_player|top_audio/i.test(cls)) return true
            const cs = win.getComputedStyle?.(el)
            if (cs && (cs.position === 'fixed' || cs.position === 'sticky')) return true
        }
        for (let el = row, k = 0; el && k < 3; el = el.parentElement, k++) {
            if (el.querySelector?.('input[type="range"], [role="slider"], [aria-label*="Пауз"], [aria-label*="Воспроиз"], [aria-label*="Pause"], [aria-label*="Play"]')) return true
        }
        return false
    }

    for (let row = titleEl.parentElement, i = 0; row && row !== doc?.body && row !== doc?.documentElement && i < 10; row = row.parentElement, i++) {
        let hasLoadedCover = false
        for (const img of row.querySelectorAll('img')) {
            if (img.complete && img.naturalWidth > 0 && isCoverSlotRect(img.getBoundingClientRect())) {
                hasLoadedCover = true
                break
            }
        }
        if (hasLoadedCover) return null
        if (!inValidContext(row)) continue

        const candidates = []
        for (const svg of row.querySelectorAll('svg')) {
            if (isControlButton(svg)) continue
            let bestForSvg = null
            for (let box = svg.parentElement, j = 0; box && box !== row && j < 7; box = box.parentElement, j++) {
                if (box.contains(titleEl)) break
                if (isControlButton(box)) break
                const rect = box.getBoundingClientRect()
                if (!isCoverSlotRect(rect)) continue
                if (isCircular(box, rect, win)) continue
                const imgs = box.querySelectorAll('img')
                if ([...imgs].some(img => img.complete && img.naturalWidth > 0)) continue
                const cand = {
                    box,
                    rect,
                    gap: Math.max(0, titleRect.left - rect.right),
                    area: rect.width * rect.height,
                    styled: hasBoxStyle(box, win),
                }
                if (!bestForSvg || (cand.styled && !bestForSvg.styled) || (cand.styled === bestForSvg.styled && cand.area >= bestForSvg.area)) {
                    bestForSvg = cand
                }
            }
            if (bestForSvg) candidates.push(bestForSvg)
        }
        if (candidates.length) {
            candidates.sort((a, b) => {
                if (Math.abs(a.gap - b.gap) > 6) return a.gap - b.gap
                if (a.styled !== b.styled) return a.styled ? -1 : 1
                return b.area - a.area
            })
            return candidates[0].box
        }
    }
    return null
}

export function installPlayerCoverFix({ state, covers = null, win = window }) {
    const doc = win.document
    if (!doc) return () => {}

    let observer = null
    let timer = 0
    let interval = 0

    const clearApplied = () => {
        for (const el of doc.querySelectorAll('[data-fck-cover]')) {
            el.style.backgroundImage = ''
            el.style.backgroundSize = ''
            el.style.backgroundPosition = ''
            el.style.backgroundRepeat = ''
            el.style.overflow = ''
            delete el.dataset.fckCover
        }
        for (const hidden of doc.querySelectorAll('[data-fck-hidden]')) {
            hidden.style.opacity = ''
            delete hidden.dataset.fckHidden
        }
    }

    const currentCover = () => {
        let cur = null
        try {
            cur = win.getAudioPlayer?.()?.getCurrentAudio?.()
        } catch {
            return null
        }
        if (!Array.isArray(cur) || cur.length < 15) return null
        const title = typeof cur[3] === 'string' ? cur[3].trim() : ''
        if (!title) return null
        const rawArtist = typeof cur[4] === 'string' ? cur[4].trim() : ''
        const artist = rawArtist.split(/\s*(?:,|&|feat\.?)\s*/i)[0].trim()
        const raw14 = typeof cur[14] === 'string' ? cur[14] : ''
        let url = raw14.split(',').map(s => s.trim()).find(s => /^https?:\/\//i.test(s) || /^blob:/i.test(s) || /^data:image\//i.test(s)) || ''
        if (!url && state.synth) {
            const synth = state.synth.get(`${cur[1]}_${cur[0]}`)
            if (synth?.thumb?.photo_600 && (/^https?:\/\//i.test(synth.thumb.photo_600) || /^blob:/i.test(synth.thumb.photo_600) || /^data:image\//i.test(synth.thumb.photo_600))) url = synth.thumb.photo_600
        }
        if (!url || !(/^(?:https:|blob:|data:image\/)/i.test(url))) return null
        if (cur[1] !== SYNTH_OWNER && VK_COVER_HOST.test(url)) return null
        if (covers && isProxyCoverUrl(url)) {
            const cached = covers.getSync(url)
            if (cached) url = cached
            else covers.load(url).then(u => { if (u) schedule() })
        }
        return { title, plainTitle: unmarked(title), artist, url }
    }

    const applyCover = (box, url) => {
        if (box.dataset.fckCover !== url) {
            box.dataset.fckCover = url
            box.style.backgroundImage = `url("${url.replace(/"/g, '\\"')}")`
            box.style.backgroundSize = 'cover'
            box.style.backgroundPosition = 'center'
            box.style.backgroundRepeat = 'no-repeat'
            box.style.overflow = 'hidden'
        }
        for (const svg of box.querySelectorAll('svg')) {
            if (svg.dataset.fckHidden !== '1') {
                svg.style.opacity = '0'
                svg.dataset.fckHidden = '1'
            }
        }
        for (const img of box.querySelectorAll('img')) {
            if ((!img.complete || img.naturalWidth === 0) && img.dataset.fckHidden !== '1') {
                img.style.opacity = '0'
                img.dataset.fckHidden = '1'
            }
        }
    }

    const sync = () => {
        timer = 0
        if (!doc.body) return
        if (!state.enabled) {
            if (doc.querySelector('[data-fck-cover], [data-fck-hidden]')) clearApplied()
            return
        }
        const info = currentCover()
        if (!info) {
            if (doc.querySelector('[data-fck-cover], [data-fck-hidden]')) clearApplied()
            return
        }
        const active = new Set()
        const walker = doc.createTreeWalker(doc.body, 4 /* SHOW_TEXT */)
        let node
        let steps = 0
        while ((node = walker.nextNode()) && steps++ < 25000) {
            const v = node.nodeValue ? node.nodeValue.trim() : ''
            if (!v || (v !== info.title && v !== info.plainTitle && unmarked(v) !== info.plainTitle)) continue
            const box = findPlaceholderBox(node.parentElement, { win, artist: info.artist })
            if (box) active.add(box)
        }
        for (const el of doc.querySelectorAll('[data-fck-cover]')) {
            if (!active.has(el) || el.dataset.fckCover !== info.url) {
                el.style.backgroundImage = ''
                el.style.backgroundSize = ''
                el.style.backgroundPosition = ''
                el.style.backgroundRepeat = ''
                el.style.overflow = ''
                delete el.dataset.fckCover
                for (const hidden of el.querySelectorAll('[data-fck-hidden]')) {
                    hidden.style.opacity = ''
                    delete hidden.dataset.fckHidden
                }
            }
        }
        for (const box of active) applyCover(box, info.url)
    }

    const schedule = () => {
        if (!timer) timer = setTimeout(sync, DEBOUNCE_MS)
    }

    const start = () => {
        if (!doc.documentElement || typeof win.MutationObserver !== 'function') return
        observer = new win.MutationObserver(schedule)
        observer.observe(doc.documentElement, { childList: true, subtree: true, characterData: true })
        interval = setInterval(sync, POLL_MS)
        sync()
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true })
    else start()

    return () => {
        if (timer) clearTimeout(timer)
        if (interval) clearInterval(interval)
        observer?.disconnect()
        clearApplied()
    }
}

const CSP_COVER_SELECTOR =
    'img[src*="avatars.yandex.net"], [style*="avatars.yandex.net"], img[src*="music-avatars.music.yandex.net"], [style*="music-avatars.music.yandex.net"], img[src*="raw.githubusercontent.com"], [style*="raw.githubusercontent.com"]'
const BG_URL_RE = /url\(\s*(['"]?)(https:\/\/[^'")\s]+)\1\s*\)/gi

function hostOf(url) {
    try {
        return new URL(url).hostname.toLowerCase()
    } catch {
        return ''
    }
}

/**
 * Fallback DOM cover rewriter for images/backgrounds already rendered from external cover hosts
 * that VK's Content-Security-Policy (img-src) blocks.
 */
export function installCspCoverFix({ state, covers, win = window }) {
    const doc = win.document
    if (!doc || !covers) return () => {}

    const cspBlockedHosts = new Set()
    let observer = null
    let timer = 0

    const replaceImg = img => {
        const src = img.getAttribute?.('src') || img.src || ''
        if (!isProxyCoverUrl(src)) return
        const cached = covers.getSync(src)
        const host = hostOf(src)
        const needsFix = Boolean(cached) || cspBlockedHosts.has(host) || (img.complete && img.naturalWidth === 0)
        if (!needsFix) return
        if (cached) {
            if (img.src !== cached) img.src = cached
            return
        }
        covers.load(src).then(usable => {
            if (usable && (img.getAttribute?.('src') === src || img.src === src)) img.src = usable
        })
    }

    const replaceBg = el => {
        const raw = el.style?.backgroundImage || ''
        if (!raw || !raw.includes('https://')) return
        BG_URL_RE.lastIndex = 0
        const urls = []
        let m
        while ((m = BG_URL_RE.exec(raw))) {
            if (isProxyCoverUrl(m[2])) urls.push(m[2])
        }
        if (!urls.length) return
        let next = raw
        let changed = false
        for (const u of new Set(urls)) {
            const cached = covers.getSync(u)
            if (cached) {
                next = next.split(u).join(cached)
                changed = true
            } else if (cspBlockedHosts.has(hostOf(u))) {
                covers.load(u).then(usable => {
                    if (usable && el.style?.backgroundImage?.includes(u)) {
                        el.style.backgroundImage = el.style.backgroundImage.split(u).join(usable)
                    }
                })
            }
        }
        if (changed && el.style.backgroundImage !== next) el.style.backgroundImage = next
    }

    const scan = () => {
        timer = 0
        if (!state.enabled || !doc.body) return
        let nodes
        try {
            nodes = doc.querySelectorAll(CSP_COVER_SELECTOR)
        } catch {
            return
        }
        for (const el of nodes) {
            if (el.tagName === 'IMG') replaceImg(el)
            if (el.style?.backgroundImage) replaceBg(el)
        }
    }

    const schedule = () => {
        if (!timer) timer = setTimeout(scan, 150)
    }

    const onCsp = e => {
        const dir = String(e.effectiveDirective || e.violatedDirective || '')
        if (!dir.startsWith('img-src')) return
        const host = hostOf(e.blockedURI || '')
        if (host === 'avatars.yandex.net' || host === 'music-avatars.music.yandex.net' || host === 'raw.githubusercontent.com') {
            cspBlockedHosts.add(host)
            schedule()
        }
    }

    const onImgError = e => {
        const target = e.target
        if (!target || target.tagName !== 'IMG') return
        const src = target.getAttribute?.('src') || target.src || ''
        if (!isProxyCoverUrl(src)) return
        cspBlockedHosts.add(hostOf(src))
        replaceImg(target)
    }

    const start = () => {
        if (!doc.documentElement) return
        doc.addEventListener('securitypolicyviolation', onCsp)
        doc.addEventListener('error', onImgError, true)
        if (typeof win.MutationObserver === 'function') {
            observer = new win.MutationObserver(schedule)
            observer.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['src', 'style'] })
        }
        scan()
    }

    if (doc.readyState === 'loading') doc.addEventListener('DOMContentLoaded', start, { once: true })
    else start()

    return () => {
        if (timer) clearTimeout(timer)
        observer?.disconnect()
        doc.removeEventListener('securitypolicyviolation', onCsp)
        doc.removeEventListener('error', onImgError, true)
    }
}
