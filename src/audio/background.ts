import type { Renderer } from './renderer.ts'
import rendererUrl from './renderer.ts?worker&url'

let frame: HTMLIFrameElement | undefined
let opening: Promise<Renderer> | undefined

/**
 * SuperDough plays into one audio context for the whole page, so a render in the page would stop playback. A hidden frame
 * loads a second copy of it, which renders while the page plays on.
 */
export function openRenderer() {
  return opening ??= new Promise<Renderer>((resolve, reject) => {
    frame = document.createElement('iframe')
    frame.hidden = true
    frame.srcdoc = `<!doctype html><script type="module" src="${new URL(rendererUrl, document.baseURI)}"></script>`
    // The script runs before the frame counts as loaded.
    frame.onload = () => {
      const { crustRenderer } = frame?.contentWindow as Window & { crustRenderer?: Renderer }
      if (crustRenderer) return resolve(crustRenderer)
      closeRenderer()
      reject(new Error('Could not load what freezing needs. Check your connection and try again.'))
    }
    document.body.append(frame)
  })
}

/** Free the memory of the second copy, along with a render that was given up. */
export function closeRenderer() {
  frame?.remove()
  frame = opening = undefined
}
