// A slow PC without the waiting: while fn runs, every Atomics.wait returns at once but moves the clocks (Date.now and
// performance.now) on by `ms`. `wallMs` moves Date.now by another step (negative: a wall clock set back meanwhile).
// Gives back { value or error, waited }: waited is how long fn took on the fake clock.
export function withSlowPauses(ms, fn, wallMs = ms) {
  const real = { wait: Atomics.wait, date: Date.now, perf: performance.now };
  const [wall, mono] = [Date.now(), performance.now()];
  let pauses = 0;
  Atomics.wait = () => {
    pauses += 1;
    if (pauses > 10000) throw new Error("the wait does not end");
    return "timed-out";
  };
  Date.now = () => wall + pauses * wallMs;
  performance.now = () => mono + pauses * ms;
  const waited = () => pauses * ms;
  try {
    return { value: fn(), waited: waited() };
  } catch (error) {
    return { error, waited: waited() };
  } finally {
    Atomics.wait = real.wait;
    Date.now = real.date;
    performance.now = real.perf;
  }
}

// The hooks.json.lock cases all three holders of the rule are tested with: a live lock, one 6 s old when the wait begins
// (it passes 10 s of age in no more than the 5 s wait), and a wall clock that runs back.
export const LIVE_LOCKS = [
  { name: "a fresh lock", age: 0 },
  { name: "a lock that gets older than 10 s during the wait", age: 6000 },
  { name: "a wall clock set back during the wait", age: 0, wallMs: -500 },
];
