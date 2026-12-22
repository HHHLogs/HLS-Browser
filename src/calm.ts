type Timers = { set(run: () => void, ms: number): unknown };
const system: Timers = { set: (run, ms) => setTimeout(run, ms).unref() };

// Runs at once, then at most once per interval while calls keep coming. The
// last call is never lost.
export function calm(
  run: () => void,
  ms: number,
  now: () => number = () => performance.now(),
  timers: Timers = system,
) {
  let last = -Infinity,
    waiting = false;
  const fire = () => {
    waiting = false;
    last = now();
    run();
  };
  return () => {
    if (waiting) return;
    const left = last + ms - now();
    if (left <= 0) return fire();
    waiting = true;
    timers.set(fire, left);
  };
}
