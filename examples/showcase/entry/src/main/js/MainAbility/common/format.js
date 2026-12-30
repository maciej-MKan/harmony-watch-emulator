export const fixed = (value, digits = 1) => Number(value).toFixed(digits);
export default class Counter {
  constructor(start = 0) { this.value = start; }
  next() { this.value += 1; return `Count: ${this.value}`; }
}
