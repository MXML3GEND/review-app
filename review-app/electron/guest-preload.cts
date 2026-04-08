import { ipcRenderer } from 'electron'
import { ipcChannels } from './ipc.js'

const routeKeyFromUrl = (input: string) => {
  const parsed = new URL(input)
  return `${parsed.pathname}${parsed.search}${parsed.hash}` || '/'
}

const sendRoute = () => {
  ipcRenderer.sendToHost(ipcChannels.previewUrlChanged, {
    url: location.href,
    routeKey: routeKeyFromUrl(location.href),
  })
}

const installHistoryHooks = () => {
  const { pushState, replaceState } = history

  history.pushState = function pushStateWrapper(...args: Parameters<History['pushState']>) {
    const result = pushState.apply(this, args as never)
    queueMicrotask(sendRoute)
    return result
  }

  history.replaceState = function replaceStateWrapper(...args: Parameters<History['replaceState']>) {
    const result = replaceState.apply(this, args as never)
    queueMicrotask(sendRoute)
    return result
  }
}

installHistoryHooks()
window.addEventListener('popstate', sendRoute)
window.addEventListener('hashchange', sendRoute)
window.addEventListener('DOMContentLoaded', sendRoute)
window.addEventListener('load', sendRoute)
sendRoute()
