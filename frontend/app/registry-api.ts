export type Anchor = { tx_hash: `0x${string}`; chain_id: number; contract_address: string; registrar: string; block_number: number | null; registered_at: number | null; message?: string };
export type Act = { id: string; source?: 'onec' | 'upload'; number: string; company: string; initials: string; description: string; date: string; amount: number; status: 'registered' | 'pending' | 'prepared' | 'unavailable' | 'stale'; hash: string; filename: string; size: number; is_demo: boolean; created_at: string; anchor?: Anchor | null };
export type RegistryEvent = { id: number; document_id: string; source?: 'onec' | 'upload'; number: string; company: string; kind: 'uploaded' | 'onec_imported' | 'example_created' | 'registered' | 'transaction_sent'; created_at: string; is_demo: boolean };
export type Verification = { result: 'match' | 'mismatch' | 'missing'; anchored: boolean; basis: string; chain_message: string; proof?: { tx_hash: string; block_number: number }; is_demo: boolean };

export async function api<T>(route: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`/api/registry/${route}`, { ...init, cache: 'no-store', signal: AbortSignal.timeout(35000) });
  if (!response.ok) {
    let message = `Ошибка сервера (${response.status})`;
    try { const body = await response.json(); message = typeof body.detail === 'string' ? body.detail : Array.isArray(body.detail) ? 'Проверьте заполнение полей документа' : message; } catch {}
    throw new Error(message);
  }
  return response.json();
}

export function fileUrl(id: string) { return `/api/registry/documents/${encodeURIComponent(id)}/file`; }
export const errorMessage = (error: unknown) => error instanceof Error ? error.message : 'Не удалось выполнить запрос';
