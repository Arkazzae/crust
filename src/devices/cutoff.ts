export const cutoff = {
  min: 160,
  max: 16000,
  fraction(hz: number) {
    return Math.max(0, Math.min(1, Math.log(hz / this.min) / Math.log(this.max / this.min)))
  },
  fromFraction(value: number) {
    const limited = Math.max(0, Math.min(1, value))
    return Math.round(this.min * (this.max / this.min) ** limited)
  },
  validate(hz: number) {
    if (!Number.isInteger(hz) || hz < this.min || hz > this.max) {
      throw new RangeError(`Use a whole number from ${this.min} to ${this.max} Hz.`)
    }
  },
}
