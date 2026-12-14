/**
 * Build-time globals substituted by vite.config.ts `define`, plus WebMCP HTML
 * attribute typings for React 19 form elements.
 */

declare global {
  /** The four-digit year the bundle was built, so SSR and the client cannot disagree. */
  const __BUILD_YEAR__: string
}

declare module 'react' {
  interface FormHTMLAttributes<T> extends HTMLAttributes<T> {
    toolname?: string
    tooldescription?: string
  }

  interface InputHTMLAttributes<T> extends HTMLAttributes<T> {
    toolparamdescription?: string
  }

  interface SelectHTMLAttributes<T> extends HTMLAttributes<T> {
    toolparamdescription?: string
  }
}

export {}
