import { useCallback, useEffect, useState } from 'react';
import { staffSignatureService } from '../services/staffSignatureService';

/** Current user's enrolled signature. status: 'loading' | 'ready'. signature null = not enrolled. */
export function useMySignature(userId?: string | null) {
  const [signature, setSignature] = useState<string | null>(() =>
    (userId ? staffSignatureService.getCached(userId) : null) ?? null
  );
  const [status, setStatus] = useState<'loading' | 'ready'>(() =>
    userId && staffSignatureService.getCached(userId) !== undefined ? 'ready' : 'loading'
  );

  const refresh = useCallback(async () => {
    if (!userId) return;
    const s = await staffSignatureService.fetch(undefined, true);
    setSignature(s);
    setStatus('ready');
  }, [userId]);

  useEffect(() => {
    if (!userId) { setSignature(null); setStatus('loading'); return; }
    let alive = true;
    staffSignatureService.fetch().then(s => { if (alive) { setSignature(s); setStatus('ready'); } });
    const unsub = staffSignatureService.subscribe(() => {
      const c = staffSignatureService.getCached(userId);
      if (alive && c !== undefined) { setSignature(c); setStatus('ready'); }
    });
    return () => { alive = false; unsub(); };
  }, [userId]);

  return { signature, status, hasSignature: !!signature, refresh };
}
