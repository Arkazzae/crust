import { samples } from '@strudel/webaudio'
import { renderPattern } from './render.ts'

// Runs in a frame of its own, with its own copy of SuperDough. See background.ts.
const renderer = {
  render: renderPattern,
  /** Make sampled sounds playable here, from the local copies of their files the page has. */
  load: (banks: object) => samples(banks, ''),
}
export type Renderer = typeof renderer

Object.assign(window, { crustRenderer: renderer })
