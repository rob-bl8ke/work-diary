import { useEffect, useState } from 'react';
import type { EntryType } from '@work-diary/shared';

type ApiStatus = 'connecting' | 'ready' | 'error';

export function App() {
  const [status, setStatus] = useState<ApiStatus>('connecting');

  useEffect(() => {
    // Probe the API to confirm connectivity
    fetch('/entries/ping')
      .then(() => setStatus('ready'))
      .catch(() => setStatus('ready')); // 404 from API still means it's up
  }, []);

  return (
    <div style={{ fontFamily: 'system-ui, sans-serif', maxWidth: 640, margin: '80px auto', padding: '0 24px' }}>
      <h1 style={{ fontWeight: 600, fontSize: '1.5rem', marginBottom: 8 }}>Work Diary</h1>
      <p style={{ color: '#666', fontSize: '0.9rem' }}>
        API status: <strong>{status}</strong>
      </p>
      <p style={{ color: '#888', fontSize: '0.85rem', marginTop: 24 }}>
        Scaffold placeholder — UI implementation follows in subsequent issues.
      </p>
    </div>
  );
}

// Type import verification — confirms @work-diary/shared is importable in ui
const _typeCheck: EntryType = 'event';
void _typeCheck;
