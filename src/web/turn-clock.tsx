import { useEffect, useState } from 'react';

export function TurnClock({ remaining, receivedAt }: { remaining: number; receivedAt: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, []);
  const seconds = Math.max(0, Math.ceil((remaining - Math.max(0, now - receivedAt)) / 1000));
  return <time className="turn-clock" aria-label={seconds + ' seconds left'}>{seconds}s</time>;
}
