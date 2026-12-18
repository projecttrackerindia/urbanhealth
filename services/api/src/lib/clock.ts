/** Injectable clock so jobs and money rules can be tested at fixed instants. */
let offsetMs = 0;
export const clock = {
  now: () => new Date(Date.now() + offsetMs),
  set(d: Date) { offsetMs = d.getTime() - Date.now(); },
  reset() { offsetMs = 0; },
};
