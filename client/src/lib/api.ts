import { useCallback, useEffect, useRef, useState } from 'react';

export class ApiError extends Error {
  constructor(public status: number, public code: string, public fields?: Record<string, string>) { super(code); }
}

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(path, {
      method: opts.method || 'GET',
      credentials: 'same-origin',
      signal: opts.signal,
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'aso' },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch (e: any) {
    if (e?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network');
  }
  let data: any = null;
  try { data = await res.json(); } catch { /* empty */ }
  if (!res.ok) {
    const err = new ApiError(res.status, data?.error || 'generic', data?.fields);
    if (res.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new CustomEvent('aso:unauthorized'));
    throw err;
  }
  return data as T;
}

/** Upload with progress via XHR (fetch has no upload progress). */
export function uploadFile(file: File, onProgress: (pct: number) => void): Promise<any> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new ApiError(0, 'generic'));
    reader.onload = () => {
      const data = String(reader.result).split(',')[1] || '';
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/files');
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('X-Requested-With', 'aso');
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        let body: any = null;
        try { body = JSON.parse(xhr.responseText); } catch { /* ignore */ }
        if (xhr.status >= 200 && xhr.status < 300) resolve(body.file);
        else reject(new ApiError(xhr.status, body?.error || 'generic', body?.fields));
      };
      xhr.onerror = () => reject(new ApiError(0, 'network'));
      xhr.send(JSON.stringify({ name: file.name, mime: file.type || 'application/octet-stream', data }));
    };
    reader.readAsDataURL(file);
  });
}

// ---- tiny query cache with tag invalidation ----
type Tag = 'tasks' | 'dashboard' | 'plan' | 'priorities' | 'conversations' | 'user' | 'focus';
const listeners = new Map<Tag, Set<() => void>>();
export function invalidate(...tags: Tag[]) {
  for (const t of tags) listeners.get(t)?.forEach((fn) => fn());
}
/** Everything that depends on task data. */
export const invalidateTaskData = () => invalidate('tasks', 'dashboard', 'plan', 'priorities');

export function useQuery<T>(path: string | null, tags: Tag[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(!!path);
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!path) return;
    const my = ++seq.current;
    setLoading(true);
    try {
      const d = await api<T>(path);
      if (my === seq.current) { setData(d); setError(null); }
    } catch (e: any) {
      if (my === seq.current) setError(e instanceof ApiError ? e : new ApiError(0, 'generic'));
    } finally {
      if (my === seq.current) setLoading(false);
    }
  }, [path]);
  useEffect(() => {
    load();
    const subs = tags.map((t) => {
      if (!listeners.has(t)) listeners.set(t, new Set());
      listeners.get(t)!.add(load);
      return t;
    });
    return () => subs.forEach((t) => listeners.get(t)!.delete(load));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [load]);
  return { data, error, loading, reload: load, setData };
}
