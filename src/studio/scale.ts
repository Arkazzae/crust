// The interface scale that studio.css sets as the root font size: 1 up to 1440 × 900 and on a 375px phone,
// larger on larger screens. Pixel sizes drawn by script multiply by it so they keep step with the CSS.
// Only the viewport size changes it, so it is read again after a resize.
let cached = 0
addEventListener('resize', () => { cached = 0 })

export function scale() {
  cached ||= parseFloat(getComputedStyle(document.documentElement).fontSize) / 16 || 1
  return cached
}
