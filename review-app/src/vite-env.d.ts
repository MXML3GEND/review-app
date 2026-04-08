/// <reference types="vite/client" />

import type { DetailedHTMLProps, HTMLAttributes } from 'react'
import type { AppApi } from './services/review'
import type { WorkspaceDesktopApi } from './services/workspaceDesktop'

type WebviewProps = DetailedHTMLProps<HTMLAttributes<HTMLElement>, HTMLElement> & {
  src?: string
  preload?: string
  partition?: string
  allowpopups?: boolean
  disablewebsecurity?: boolean
  nodeintegration?: boolean
  webpreferences?: string
  useragent?: string
}

declare global {
  interface Window {
    api: AppApi
    reviewApp?: AppApi
    workspaceDesktop?: WorkspaceDesktopApi
  }

  namespace JSX {
    interface IntrinsicElements {
      webview: WebviewProps
    }
  }
}

export {}
