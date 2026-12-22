// Messages between the page-side script (MAIN world) and the content script (isolated world).
// Both share the DOM, so CustomEvents on `document` are the transport. The payload is a JSON string
// (structured values in `detail` are not reliably readable across worlds).
//
// Direction rules (security):
//   ext -> page : init, delta, report-request, lyrics   (overrides, a request for diagnostics, the lines of a lyrics file)
//   page -> ext : hello, seen, report, lyrics           (the page announces itself, reports which tracks it saw, answers a diagnostics request,
//                                                        and asks for a lyrics file: only addresses the list itself names are served)
// The extension never accepts write commands from the page.

export const EVT_TO_PAGE = 'fckcensor-vk:to-page'
export const EVT_TO_EXT = 'fckcensor-vk:to-ext'

export function emit(target, name, message) {
    target.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(message) }))
}

export function listen(target, name, callback) {
    const handler = event => {
        let message
        try {
            message = JSON.parse(event.detail)
        } catch {
            return
        }
        if (message && typeof message.t === 'string') callback(message)
    }
    target.addEventListener(name, handler)
    return () => target.removeEventListener(name, handler)
}
