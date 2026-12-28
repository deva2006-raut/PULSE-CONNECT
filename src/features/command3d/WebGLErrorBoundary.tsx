import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle } from 'lucide-react'

interface Props {
  fallbackTitle?: string
  fallbackBody?: string
  children: ReactNode
}

interface State {
  hasError: boolean
  message: string
}

export function isWebGLAvailable(): boolean {
  try {
    const canvas = document.createElement('canvas')
    return Boolean(
      window.WebGLRenderingContext &&
        (canvas.getContext('webgl2') || canvas.getContext('webgl') || canvas.getContext('experimental-webgl')),
    )
  } catch {
    return false
  }
}

export class WebGLErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' }

  static getDerivedStateFromError(error: Error): State {
    return { hasError: true, message: error.message }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Intentionally concise; no sensitive data logged.
    void error
    void info
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="state-box warn" role="alert">
          <strong><AlertTriangle size={15} style={{ verticalAlign: 'text-bottom', marginRight: 6 }} />{this.props.fallbackTitle ?? '3D view unavailable on this device'}</strong>
          <span>{this.props.fallbackBody ?? 'WebGL rendering could not start. Use the accessible list or Geographic Map tab instead.'}</span>
        </div>
      )
    }
    return this.props.children
  }
}
