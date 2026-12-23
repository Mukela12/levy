const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000'

/**
 * Attach the logged-in user's Supabase access token so the backend can
 * verify identity. The backend authorizes every owner-scoped endpoint from
 * this token (it no longer trusts a client-supplied user_id), so any call
 * that touches user data must carry it. Reads the live session straight
 * from the Supabase browser client, so callers don't have to thread a token
 * through every function.
 */
export async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { createClient } = await import('@/lib/supabase')
    const supabase = createClient()
    const { data } = await supabase.auth.getSession()
    const token = data.session?.access_token
    return token ? { Authorization: `Bearer ${token}` } : {}
  } catch {
    return {}
  }
}

interface ChatResponse {
  answer: string
  chunks_used: ChunkUsed[]
  chunks_retrieved: number
  model: string
  usage: { input_tokens: number; output_tokens: number }
  timing: { embedding_ms: number; retrieval_ms: number; generation_ms: number; total_ms: number }
}

export interface AmendedSection {
  section: string
  /** The amending Act, as a name a reader can find. */
  by: string
  year?: number | null
  acknowledged?: boolean
  read?: boolean
}

export interface CitationVerdict {
  text: string
  /** In a Matter's check: the chat or draft that first cites it. */
  source?: { kind: 'chat' | 'draft'; id: string; title: string } | null
  kind: 'case' | 'statute'
  status: 'verified' | 'not_found'
  document_id?: string
  title?: string
  /** An English or other foreign authority: fairly outside the Zambian library. */
  foreign?: boolean
  /**
   * Set only when the law map is sure about the cited Act: repealed, its
   * replacement passed but not shown to commence ("repeal pending"), or
   * itself passed but not shown to be in force ("not in force").
   */
  law_status?: 'repealed' | 'repeal pending' | 'not in force'
  /** Names of the Acts that repealed it, or will. */
  replaced_by?: string[]
  /** Repealed on a commencement that is reported but not verified. */
  reported?: boolean
  /** For an Act not in force: the Acts that still apply until it commences. */
  still_applies?: string[]
  /** The answer itself already calls this Act repealed wherever it names it. */
  acknowledged?: boolean
  /**
   * Sections the answer cites from this Act that have been repealed or
   * replaced, though the Act itself may be in force (section 24 of the
   * Immigration and Deportation Act 2010, repealed in 2016).
   */
  section_status?: DeadSection[]
  /**
   * Sections the answer cites that a later Act amended. Still law, but the
   * wording may have changed. `read` says the amending Act was read for this
   * answer; `acknowledged` that the answer names the amendment.
   */
  section_amended?: AmendedSection[]
  /** Judgments in the library that cite this case. */
  cited_by?: number
  /** A later reversal, departure or per incuriam holding, each confirmed by hand. */
  treatment?: CaseTreatment[]
  /** The answer already says the case was reversed or departed from. */
  treatment_acknowledged?: boolean
  /** Not held by Levy, but cited by judgments it holds: the case is real. */
  known?: KnownCase
  /** ZambiaLII's index was asked and does not list the case under these names. */
  index_checked?: boolean
  /** A later English Act was cited; this is the Act of that name Zambia applies. */
  applied_instead?: { document_id: string; title: string }
  /** Authorities check only: the sentence of the lawyer's document that cites it. */
  context?: string
  /** Authorities check only: how many times the document cites it. */
  mentions?: number
  /** Quotations the answer attributes to this authority, compared with its text. */
  quotes?: QuoteCheck[]
  /** Not held under this name, but named in a source Levy read while answering. */
  seen?: SeenSource
  /** The answer itself says it could not verify this authority. */
  disclaimed?: boolean
  /** The answer's closing "Source check" section went back to this authority. */
  checked?: boolean
}

/** Where, in what Levy read, an authority it does not hold by name was found. */
export interface SeenSource {
  /**
   * `index` is ZambiaLII's judgment index: the case exists, but only a summary was read.
   * `leading` is Levy's hand-checked list of leading English and international cases:
   * the case exists and is reported at `citation`; Levy does not hold the judgment.
   */
  in: 'library' | 'official' | 'index' | 'leading' | 'institutional' | 'news' | 'unofficial'
  tool?: string
  document_id?: string
  title?: string
  url?: string
  page?: number
  /** From the index: the neutral citation, court and date as ZambiaLII lists them. */
  citation?: string
  court?: string
  date?: string
  /** The index lists the case under a different number or year from the answer's. */
  conflict?: boolean
}

export interface CaseTreatment {
  treatment: 'reversed' | 'departed from' | 'held per incuriam' | string
  judgment?: string | null
  court?: string | null
  year?: number | null
  extent?: string | null
  document_id?: string
}

export interface KnownCase {
  name: string
  cited_by: number
  /** The report citation the library's judgments use, e.g. "(1982) ZR 172". */
  citation?: string | null
  /** The answer's year differs from how those judgments cite the case. */
  year_conflict?: boolean
}

export interface QuoteCheck {
  status: 'verbatim' | 'close' | 'elsewhere' | 'amended' | 'not_found'
  section?: string
  /** For "elsewhere": the section that does contain the words. */
  found_in?: string
  /** For "amended": the amending Act that contains the words. */
  amending_act?: string
  quote: string
}

export interface DeadSection {
  section: string
  status: 'repealed' | 'replaced'
  /** The amending Act, e.g. "Immigration and Deportation (Amendment) Act, 2016 (No. 19 of 2016)". */
  by: string
  /** The answer already says so in the section's own sentence. */
  acknowledged?: boolean
}

/** What the law map says about a retrieved passage's Act. */
export type PassageLawStatus = 'repealed' | 'repeal pending' | 'not in force' | 'bill'
/** What the section map says about the passage's own section. */
export type PassageSectionState = 'repealed' | 'replaced' | 'amended' | 'uncertain'

interface ChunkUsed {
  id: string
  document_id?: string
  act_name: string
  section: string
  part: string
  page_start: number
  page_end: number
  similarity: number
  content_preview: string
  law_status?: PassageLawStatus
  section_state?: PassageSectionState
}

interface SearchResult {
  id: string
  content: string
  act_name: string
  section: string
  part: string
  page_start: number
  page_end: number
  similarity: number
}

interface SearchResponse {
  results: SearchResult[]
  total: number
  timing: { embedding_ms: number; retrieval_ms: number; total_ms: number }
}

interface DocumentInfo {
  title: string
  year: number
  total_chunks: number
  total_sections: number
}

interface DocumentsResponse {
  documents: number
  details: DocumentInfo[]
}

export interface LibraryDocument {
  id: string
  title: string
  short_name?: string
  year?: number | null
  document_type?: string
  total_chunks?: number
  pdf_page_count?: number
  pdf_size_bytes?: number
  pdf_storage_path?: string | null
  canonical_url?: string | null
  is_global: boolean
  owner_id?: string | null
  folder_id?: string | null
  created_at?: string
  attached_at?: string
}

export interface DocumentsByVisibility {
  global: LibraryDocument[]
  owned: LibraryDocument[]
  attached: LibraryDocument[]
  counts: { global: number; owned: number; attached: number }
}

export async function listDocumentsForUser(
  userId?: string,
  sessionId?: string,
  folderId?: string | null,
): Promise<DocumentsByVisibility> {
  const params = new URLSearchParams()
  if (userId) params.set('user_id', userId)
  if (sessionId) params.set('session_id', sessionId)
  if (folderId) params.set('folder_id', folderId)
  const r = await fetch(`${API_URL}/api/documents?${params.toString()}`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`documents ${r.status}`)
  return r.json()
}

export async function attachDocumentToSession(sessionId: string, documentId: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/sessions/${sessionId}/documents/attach`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ document_id: documentId }),
  })
  if (!r.ok) throw new Error(`attach ${r.status}`)
}

export async function detachDocumentFromSession(sessionId: string, documentId: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/sessions/${sessionId}/documents/${documentId}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  })
  if (!r.ok) throw new Error(`detach ${r.status}`)
}

export async function listSessionDocuments(sessionId: string): Promise<{ documents: LibraryDocument[] }> {
  const r = await fetch(`${API_URL}/api/sessions/${sessionId}/documents`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`session-docs ${r.status}`)
  return r.json()
}

// ─── Answer feedback ────────────────────────────────────────────────────────

/** Record a thumbs up/down on one of Levy's answers. Re-voting replaces. */
export async function submitFeedback(
  messageId: string,
  rating: 'up' | 'down',
  reason?: string,
): Promise<void> {
  const r = await fetch(`${API_URL}/api/messages/${messageId}/feedback`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ rating, reason: reason ?? null }),
  })
  if (!r.ok) throw new Error(`feedback ${r.status}`)
}

/** Undo a vote (the user clicked the same thumb again). */
export async function clearFeedback(messageId: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/messages/${messageId}/feedback`, {
    method: 'DELETE',
    headers: await authHeaders(),
  })
  if (!r.ok) throw new Error(`feedback-clear ${r.status}`)
}

/**
 * Delete the signed-in user's account and everything it owns. The server
 * removes the data first and the sign-in last; repeating after a failure is
 * safe and finishes the job.
 */
export async function deleteAccount(): Promise<void> {
  const r = await fetch(`${API_URL}/api/account`, {
    method: 'DELETE',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ confirm: 'delete' }),
  })
  if (!r.ok) throw new Error(`account-delete ${r.status}`)
}

// ─── Folders ────────────────────────────────────────────────────────────────

export interface FolderRow {
  id: string
  name: string
  created_at?: string
  doc_count: number
}

export async function listFolders(userId: string): Promise<{ folders: FolderRow[]; unfiled_count: number }> {
  const r = await fetch(`${API_URL}/api/folders?user_id=${encodeURIComponent(userId)}`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`folders ${r.status}`)
  return r.json()
}

export async function createFolder(userId: string, name: string): Promise<FolderRow> {
  const r = await fetch(`${API_URL}/api/folders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ user_id: userId, name }),
  })
  if (!r.ok) throw new Error((await r.text()) || `create folder ${r.status}`)
  return r.json()
}

export async function renameFolder(folderId: string, name: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/folders/${folderId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ name }),
  })
  if (!r.ok) throw new Error(`rename ${r.status}`)
}

export async function deleteFolder(folderId: string, cascade = false): Promise<void> {
  const r = await fetch(`${API_URL}/api/folders/${folderId}?cascade=${cascade}`, { method: 'DELETE', headers: await authHeaders() })
  if (!r.ok) throw new Error(`delete ${r.status}`)
}

export async function moveDocumentToFolder(documentId: string, folderId: string | null): Promise<void> {
  const r = await fetch(`${API_URL}/api/documents/${documentId}/folder`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ folder_id: folderId }),
  })
  if (!r.ok) throw new Error(`move ${r.status}`)
}

// ─── Templates ──────────────────────────────────────────────────────────────

export interface TemplateRow {
  id: string
  name: string
  description?: string | null
  file_type: 'docx' | 'pdf' | 'txt' | 'md' | 'png' | 'jpg' | 'webp'
  file_size_bytes?: number | null
  page_count?: number | null
  preview_text?: string | null
  folder_id?: string | null
  created_at?: string
  updated_at?: string
}

export interface TemplateFolderRow {
  id: string
  name: string
  created_at?: string
  doc_count: number
}

export interface TemplateSuggestion {
  id: string
  name: string
  description?: string
  file_type: 'docx' | 'pdf' | 'txt' | 'md' | 'png' | 'jpg' | 'webp'
  page_count?: number | null
  preview?: string
}

export async function listTemplates(
  userId: string,
  folderId?: string | null,
): Promise<{ templates: TemplateRow[]; count: number }> {
  const params = new URLSearchParams()
  params.set('user_id', userId)
  if (folderId) params.set('folder_id', folderId)
  const r = await fetch(`${API_URL}/api/templates?${params.toString()}`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`templates ${r.status}`)
  return r.json()
}

export async function uploadTemplate(
  file: File,
  options: { userId: string; name?: string; description?: string; folderId?: string | null },
): Promise<{ template: TemplateRow }> {
  const params = new URLSearchParams()
  params.set('user_id', options.userId)
  if (options.name) params.set('name', options.name)
  if (options.description) params.set('description', options.description)
  if (options.folderId) params.set('folder_id', options.folderId)
  const formData = new FormData()
  formData.append('file', file)
  const r = await fetch(`${API_URL}/api/templates/upload?${params.toString()}`, {
    method: 'POST',
    headers: await authHeaders(),
    body: formData,
  })
  if (!r.ok) throw new Error((await r.text()) || `upload-template ${r.status}`)
  return r.json()
}

// Template folders
export async function listTemplateFolders(
  userId: string,
): Promise<{ folders: TemplateFolderRow[]; unfiled_count: number }> {
  const r = await fetch(`${API_URL}/api/template-folders?user_id=${encodeURIComponent(userId)}`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`template-folders ${r.status}`)
  return r.json()
}

export async function createTemplateFolder(userId: string, name: string): Promise<TemplateFolderRow> {
  const r = await fetch(`${API_URL}/api/template-folders`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ user_id: userId, name }),
  })
  if (!r.ok) throw new Error((await r.text()) || `create template folder ${r.status}`)
  return r.json()
}

export async function renameTemplateFolder(folderId: string, name: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/template-folders/${folderId}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ name }),
  })
  if (!r.ok) throw new Error(`rename ${r.status}`)
}

export async function deleteTemplateFolder(folderId: string, cascade = false): Promise<void> {
  const r = await fetch(`${API_URL}/api/template-folders/${folderId}?cascade=${cascade}`, {
    method: 'DELETE',
    headers: await authHeaders(),
  })
  if (!r.ok) throw new Error(`delete ${r.status}`)
}

export async function moveTemplateToFolder(templateId: string, folderId: string | null): Promise<void> {
  const r = await fetch(`${API_URL}/api/templates/${templateId}/folder`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ folder_id: folderId }),
  })
  if (!r.ok) throw new Error(`move ${r.status}`)
}

export async function updateTemplate(id: string, patch: { name?: string; description?: string }): Promise<void> {
  const r = await fetch(`${API_URL}/api/templates/${id}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify(patch),
  })
  if (!r.ok) throw new Error(`update-template ${r.status}`)
}

export async function deleteTemplate(id: string): Promise<void> {
  const r = await fetch(`${API_URL}/api/templates/${id}`, { method: 'DELETE', headers: await authHeaders() })
  if (!r.ok) throw new Error(`delete-template ${r.status}`)
}

export async function getTemplateSignedUrl(id: string): Promise<{ signed_url: string; name: string; file_type: string }> {
  const r = await fetch(`${API_URL}/api/templates/${id}/file`, { headers: await authHeaders() })
  if (!r.ok) throw new Error(`template-url ${r.status}`)
  return r.json()
}

export async function sendQuery(
  question: string,
  options?: { model?: string; top_k?: number; threshold?: number; token?: string }
): Promise<ChatResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (options?.token) headers['Authorization'] = `Bearer ${options.token}`

  const res = await fetch(`${API_URL}/api/chat`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query: question,
      model: options?.model,
      top_k: options?.top_k,
      threshold: options?.threshold,
    }),
  })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  return res.json()
}

export async function searchCorpus(
  query: string,
  options?: { top_k?: number; threshold?: number; token?: string }
): Promise<SearchResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (options?.token) headers['Authorization'] = `Bearer ${options.token}`

  const res = await fetch(`${API_URL}/api/search`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query,
      top_k: options?.top_k,
      threshold: options?.threshold,
    }),
  })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  return res.json()
}

/**
 * What Levy searched and read for one answer, built by the server from the
 * turn's own tool calls (never written by the model).
 */
export interface ScopeNote {
  /** Places looked in, in the order they were first used. */
  searched: Array<'library' | 'index' | 'official' | 'web'>
  library_docs?: number
  official_pages?: number
  other_pages?: number
  /** Cases read only as a ZambiaLII summary. */
  summaries?: number
  failed_reads?: number
  /** Known holes in the library that bear on the question. */
  gaps?: Array<{ id: string; text: string }>
}

export interface AuthorityCheck {
  citations: CitationVerdict[]
  /** Authorities found in the text; `checked` is lower when the document cites more than one check covers. */
  found: number
  checked: number
  chars: number
  truncated: boolean
  filename?: string
}

/** A failed check whose message was written for the reader (a scan, an old .doc, too many checks). */
export class AuthorityCheckError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.name = 'AuthorityCheckError'
    this.status = status
  }
}

async function authorityResponse(res: Response): Promise<AuthorityCheck> {
  if (res.ok) return res.json()
  let detail = ''
  try { detail = String((await res.json())?.detail || '') } catch { /* not JSON */ }
  throw new AuthorityCheckError(
    res.status,
    res.status === 401 ? 'Sign in to check a document.'
      : res.status === 413 ? 'That file is too large. Paste the part with the authorities in it.'
        : (res.status === 400 || res.status === 429) && detail ? detail
          : 'The check could not finish. Try again.',
  )
}

/** Check the Acts and cases cited in pasted text. Nothing is stored. */
export async function checkAuthoritiesText(text: string): Promise<AuthorityCheck> {
  const res = await fetch(`${API_URL}/api/authorities/check`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ text }),
  })
  return authorityResponse(res)
}

/** Check the Acts and cases cited in a Word file or PDF. The file is not stored. */
export async function checkAuthoritiesFile(file: File): Promise<AuthorityCheck> {
  const body = new FormData()
  body.append('file', file)
  const res = await fetch(`${API_URL}/api/authorities/check-file`, { method: 'POST', headers: await authHeaders(), body })
  return authorityResponse(res)
}

/** Every authority a Matter's answers and drafts cite, checked now. Nothing is stored. */
export async function checkMatterAuthorities(matterId: string): Promise<AuthorityCheck & { chats: number; drafts: number }> {
  const res = await fetch(`${API_URL}/api/matters/` + `${encodeURIComponent(matterId)}/authorities`, { headers: await authHeaders() })
  return authorityResponse(res) as Promise<AuthorityCheck & { chats: number; drafts: number }>
}

// ─── Compare many: the same questions asked of 2 to 20 library documents ───

export interface CompareDoc {
  id: string
  title: string
  short_name?: string | null
  document_type: string
  year?: number | null
  pdf_page_count?: number | null
  match?: 'title' | 'text'
}

export interface CompareCell {
  found: boolean
  answer: string
  quote: string
  verified?: boolean
  page?: number | null
  pages?: string
  note?: string
}

export interface CompareRow {
  id: string
  title: string
  type?: string
  year?: number | null
  pages?: number | null
  status: 'waiting' | 'reading' | 'done' | 'no_text' | 'error'
  coverage?: 'whole' | 'parts'
  pages_read?: number
  cells: CompareCell[]
}

export interface CompareTable {
  id: string
  title: string
  created_at?: string
  status: 'running' | 'done' | 'stopped'
  questions: string[]
  docs: CompareRow[]
}

export interface CompareSummary {
  id: string
  title: string
  created_at: string
  status: CompareTable['status']
  documents: number
  questions: number
}

export class CompareError extends Error {
  constructor(public status: number, message: string) { super(message) }
}

async function compareJson<T>(res: Response): Promise<T> {
  if (res.ok) return res.json()
  let detail = ''
  try { detail = String((await res.json())?.detail || '') } catch { /* not JSON */ }
  throw new CompareError(
    res.status,
    res.status === 401 ? 'Sign in to compare documents.'
      : (res.status === 400 || res.status === 429 || res.status === 503) && detail ? detail
        : 'Levy could not reach the library. Check your connection and try again.',
  )
}

export async function findCompareDocuments(q: string, kind?: string): Promise<CompareDoc[]> {
  const params = new URLSearchParams({ q, ...(kind ? { kind } : {}) })
  const res = await fetch(`${API_URL}/api/compare/find?${params}`, { headers: await authHeaders() })
  return (await compareJson<{ documents: CompareDoc[] }>(res)).documents
}

export async function startComparison(documentIds: string[], questions: string[], title?: string): Promise<CompareTable> {
  const res = await fetch(`${API_URL}/api/compare`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
    body: JSON.stringify({ document_ids: documentIds, questions, title }),
  })
  return compareJson<CompareTable>(res)
}

export async function getComparison(id: string): Promise<CompareTable> {
  const res = await fetch(`${API_URL}/api/compare/${id}`, { headers: await authHeaders() })
  return compareJson<CompareTable>(res)
}

export async function listComparisons(): Promise<CompareSummary[]> {
  const res = await fetch(`${API_URL}/api/compare`, { headers: await authHeaders() })
  return (await compareJson<{ comparisons: CompareSummary[] }>(res)).comparisons
}

/** The table as an Excel or Word file, ready to save. */
export async function exportComparison(id: string, title: string, format: 'xlsx' | 'docx'): Promise<{ blob: Blob; filename: string }> {
  const res = await fetch(`${API_URL}/api/compare/${id}/export?format=${format}`, { headers: await authHeaders() })
  if (!res.ok) throw new CompareError(res.status, 'The file could not be made. Try again.')
  const name = title.replace(/[^\w\- ]+/g, '').trim().slice(0, 80) || 'Comparison'
  return { blob: await res.blob(), filename: `${name}.${format}` }
}

export async function getDocuments(token?: string): Promise<DocumentsResponse> {
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${API_URL}/api/documents`, { headers })
  if (!res.ok) throw new Error(`API error: ${res.status}`)
  return res.json()
}

export async function uploadDocument(
  file: File,
  token?: string,
  userId?: string,
  folderId?: string | null,
): Promise<{
  status: string
  document_id: string
  chunks_created?: number
  tier?: 'inline' | 'rag'
  page_count?: number
  suggest_promotion?: boolean
  /** No text layer (a scan or photo): the model must read its pages as images. */
  needs_ocr?: boolean
  text_chars?: number
}> {
  const headers: Record<string, string> = token
    ? { Authorization: `Bearer ${token}` }
    : await authHeaders()

  const formData = new FormData()
  formData.append('file', file)

  const params = new URLSearchParams()
  if (userId) params.set('user_id', userId)
  if (folderId) params.set('folder_id', folderId)
  const qs = params.toString()
  const url = qs ? `${API_URL}/api/documents/upload?${qs}` : `${API_URL}/api/documents/upload`
  const res = await fetch(url, {
    method: 'POST',
    headers,
    body: formData,
  })
  if (!res.ok) throw new Error(`Upload error: ${res.status}`)
  return res.json()
}

export interface WebSource {
  title?: string
  url: string
  snippet?: string
  domain?: string
  score?: number
}

export interface ToolCallEvent {
  id: string
  name: string
  input: Record<string, unknown>
}

export interface ArtifactView {
  id: string
  title: string
  kind: 'pdf' | 'docx' | 'md' | 'txt' | 'email'
  source: 'generated' | 'extracted' | 'merged' | 'uploaded' | 'fetched'
  page_count?: number
  size_bytes?: number
  meta?: Record<string, unknown>
  created_at?: string
  storage_path?: string
}

export interface ToolResultEvent {
  id: string
  name: string
  ok: boolean
  db: ChunkUsed[]
  web: WebSource[]
  artifact?: ArtifactView | null
  ms: number
}

export interface AgentDoneMetadata {
  chunks_used: ChunkUsed[]
  web_sources: WebSource[]
  timing: Record<string, number>
  iterations?: number
  usage?: { input_tokens: number; output_tokens: number }
  model?: string
}

export interface CompactionEvent {
  tokens_before: number
  tokens_after: number
  summarised_messages: number
  kept_messages: number
  summary_chars?: number
  model?: string
  error?: string
}

export interface TemplateSuggestionEvent {
  tool_call_id: string
  templates: TemplateSuggestion[]
}

export interface ApplicationPlan {
  cause_of_action: string
  procedural_mode: string
  court_division: string
  urgency: 'ex_parte' | 'inter_partes'
  reliefs: string[]
  documents_to_file: string[]
  statutory_basis?: string[]
  authorities?: string[]
  notes?: string | null
}

export interface ApplicationPlanEvent {
  tool_call_id: string
  plan: ApplicationPlan
}

export interface EntitlementLineItem {
  item: string
  status: 'owed' | 'conditional' | 'contested' | 'not_applicable' | 'compliance' | 'needs_input'
  basis: string
  amount?: number | null
  formula?: string
  note?: string
}

export interface ExitEntitlementBreakdown {
  kind?: 'exit'
  currency: string
  monthly_basic_pay: number
  years_of_service: number
  termination_reason: string
  contract_type: string
  daily_rate: number
  line_items: EntitlementLineItem[]
  total_clearly_owed: number
  needs_input: string[]
  contested: string[]
  assumptions: string[]
  disclaimer: string
}

/** One line of the payroll calculator (backend services/payroll.py). */
export interface PayrollLine {
  item: string
  status: 'required' | 'contractual' | 'conditional' | 'needs_input' | 'deduction' | 'employer' | 'info'
  basis: string
  amount?: number | null
  formula?: string
  note?: string
}

export interface PayrollCheck {
  item: string
  paid: number | null
  required: number | null
  difference: number | null
  status: 'ok' | 'underpaid' | 'over_deducted' | 'check'
  basis?: string
  note?: string
}

export interface PayrollFlag {
  severity: 'breach' | 'check' | 'info'
  message: string
  basis?: string
}

export interface PayrollBreakdown {
  kind: 'payroll'
  currency: string
  employee_type: string
  wage_order: string
  wage_order_label: string
  category: number | null
  order_applies: 'yes' | 'conditional' | 'no' | 'unknown'
  minimum_basic: number | null
  basic_paid: number
  required_basic: number
  hourly_rate: number
  hourly_rate_formula: string
  overtime_hours: number
  earnings: PayrollLine[]
  deductions: PayrollLine[]
  employer_costs: PayrollLine[]
  minimum_gross: number
  total_deductions: number
  net_pay: number
  audit: PayrollCheck[]
  total_underpaid: number
  /** Also counting required lines the payslip does not show. */
  total_if_unpaid?: number
  flags: PayrollFlag[]
  needs_input: string[]
  assumptions: string[]
  disclaimer: string
}

/** One line of final pay or gratuity (backend services/final_pay.py). */
export interface FinalPayLine {
  item: string
  group: 'due' | 'deduction' | 'setoff' | 'employer' | 'info'
  status: 'owed' | 'conditional' | 'contested' | 'needs_input' | 'not_applicable' | 'deduction' | 'setoff' | 'employer' | 'info' | 'check'
  basis: string
  amount?: number | null
  formula?: string
  note?: string
  taxable?: boolean | null
}

/** Final pay when employment ends (calculate_payroll, mode "final_pay"). */
export interface FinalPayBreakdown {
  kind: 'final_pay'
  currency: string
  termination_reason: string
  contract_type: string
  termination_date: string
  monthly_basic_pay: number
  monthly_allowances: number
  lines: FinalPayLine[]
  total_due: number
  /** Conditional or contested items, left out of the net. */
  total_conditional: number
  taxable_total: number
  total_deductions: number
  net_before_setoff: number
  setoff: number
  net_payable: number
  /** What the set-off could not absorb: a debt to claim, not a deduction. */
  balance_claimable: number
  net_if_conditional_paid: number
  flags: PayrollFlag[]
  needs_input: string[]
  assumptions: string[]
  disclaimer: string
}

/** Gratuity accrued to a date (calculate_payroll, mode "gratuity"). */
export interface GratuityBreakdown {
  kind: 'gratuity'
  currency: string
  contract_type: string
  monthly_basic_pay: number
  rate: number
  period_start: string
  as_of: string
  months: number
  basic_earned: number
  accrued: number
  advanced: number
  balance: number
  projected_at_end: number | null
  lines: FinalPayLine[]
  flags: PayrollFlag[]
  needs_input: string[]
  assumptions: string[]
  disclaimer: string
}

/** One deadline (backend services/deadlines.py, tool `calculate_deadline`). */
export interface DeadlineItem {
  rule: string
  label?: string
  court?: string
  from?: string
  basis?: string
  source_document_id?: string
  notes?: string[]
  error?: string
  period?: string
  start_date?: string
  plain_end?: string
  /** The last day in law, after any roll-over the rule gives. */
  last_day?: string
  /** The safe date: the last working day on or before the plain last day. */
  file_by?: string
  /** Window rules only: the first day the step may be taken. */
  earliest?: string
  status?: 'upcoming' | 'today' | 'last_day_only' | 'passed' | 'not_yet_open'
  days_left?: number
  steps?: string[]
}

export interface DeadlineBreakdown {
  kind: 'deadline'
  today: string
  items: DeadlineItem[]
  declared_holidays: { date: string; name: string }[]
  counting_basis: string
  flags: PayrollFlag[]
  needs_input: string[]
  assumptions: string[]
  disclaimer: string
}

/** All the calculators ride the same stream event; `kind` tells them apart. */
export type EntitlementBreakdown = ExitEntitlementBreakdown | PayrollBreakdown | FinalPayBreakdown | GratuityBreakdown | DeadlineBreakdown

export function isDeadline(b: EntitlementBreakdown): b is DeadlineBreakdown {
  return (b as { kind?: string }).kind === 'deadline'
}

export function isPayroll(b: EntitlementBreakdown): b is PayrollBreakdown {
  return (b as PayrollBreakdown).kind === 'payroll'
}

export function isFinalPay(b: EntitlementBreakdown): b is FinalPayBreakdown | GratuityBreakdown {
  const kind = (b as { kind?: string }).kind
  return kind === 'final_pay' || kind === 'gratuity'
}

export interface EntitlementBreakdownEvent {
  tool_call_id: string
  breakdown: EntitlementBreakdown
}

export interface CaseLawMatch {
  document_id: string
  case: string
  citation?: string
  court?: string
  area?: string
  year?: number | null
  page_count?: number | null
  holding?: string
  similarity?: number
}

export interface CaseLawEvent {
  tool_call_id: string
  cases: CaseLawMatch[]
}

// ── Study Mode ────────────────────────────────────────────────────────────
export interface CheatSheet {
  title: string
  area: string
  topic: string
  key_statutes?: Array<{ name: string; note?: string }>
  sections: Array<{ heading: string; points: string[] }>
  key_cases?: Array<{ name: string; holding?: string }>
  exam_traps?: string[]
  mnemonic?: string
  artifact_id?: string
}

export interface CheatSheetEvent {
  tool_call_id: string
  cheat_sheet: CheatSheet
}

export interface QuizQuestion {
  stem: string
  options: string[]
  correct_index: number
  explanation?: string
  citation?: string
}

export interface Quiz {
  title: string
  area: string
  topic: string
  questions: QuizQuestion[]
}

export interface QuizEvent {
  tool_call_id: string
  quiz: Quiz
}

export interface DiagramEvent {
  tool_call_id: string
  /** Checked and drawn by lib/diagram.ts; never trusted as given. */
  diagram: unknown
}

export interface AskUserEvent {
  id?: string
  question: string
  options?: string[]
  allow_free_text?: boolean
}

export interface StreamHandlers {
  /**
   * The server accepted this run: the request got past auth, the trial gate
   * and the duplicate-run guard. Only now is the question definitely going to
   * be answered, so this is when it is worth persisting.
   */
  onAccepted?: () => void
  /** Free-trial budget for signed-out visitors, sent once at stream start. */
  onTrial?: (info: { remaining: number; limit: number; pass?: string }) => void
  /**
   * Row id of the saved assistant message, emitted once the server has
   * persisted it. Needed so the answer can take feedback immediately —
   * votes happen while the answer is on screen, or not at all.
   */
  onSaved?: (messageId: string) => void
  /** The run's id, sent first: what a guest collects a dropped answer with. */
  onRun?: (runId: string) => void
  onThinking?: () => void
  onToken?: (text: string) => void
  onToolCall?: (call: ToolCallEvent) => void
  onToolResult?: (result: ToolResultEvent) => void
  onArtifact?: (artifact: ArtifactView) => void
  onCompaction?: (event: CompactionEvent) => void
  onTemplateSuggestion?: (event: TemplateSuggestionEvent) => void
  onApplicationPlan?: (event: ApplicationPlanEvent) => void
  onEntitlementBreakdown?: (event: EntitlementBreakdownEvent) => void
  onCaseLaw?: (event: CaseLawEvent) => void
  onCheatSheet?: (event: CheatSheetEvent) => void
  onQuiz?: (event: QuizEvent) => void
  onDiagram?: (event: DiagramEvent) => void
  onAskUser?: (event: AskUserEvent) => void
  onCitationAudit?: (citations: CitationVerdict[]) => void
  /** What was searched and read for the finished answer. */
  onScope?: (scope: ScopeNote) => void
  onDone?: (metadata: AgentDoneMetadata) => void
  onError?: (message: string) => void
}

/**
 * A guest's answer whose stream dropped: null while it is still being written,
 * the saved row's shape when ready. Throws RunGone when the server no longer
 * holds it (kept 15 minutes, and lost if the server restarted).
 */
export class RunGone extends Error {}

export async function collectRun(runId: string): Promise<Record<string, unknown> | null> {
  const res = await fetch(`${API_URL}/api/chat/run/${encodeURIComponent(runId)}`, { cache: 'no-store' })
  if (res.status === 202) return null
  if (res.status === 404) throw new RunGone('gone')
  if (!res.ok) return null
  return ((await res.json()) as { message?: Record<string, unknown> }).message ?? null
}

/**
 * The server is already running this exact question for this thread.
 *
 * Not a failure: a run outlives the connection that started it, so when a
 * stream drops and the question is sent again the first run is still writing
 * the answer. Callers wait for it rather than showing an error.
 */
export class AlreadyAnswering extends Error {
  constructor(detail?: string) {
    super(detail || 'Levy is still answering that question. The answer will appear shortly.')
    this.name = 'AlreadyAnswering'
  }
}

export async function streamQuery(
  question: string,
  options?: {
    model?: string
    top_k?: number
    token?: string
    webSearch?: boolean
    history?: Array<{ role: string; content: string }>
    userId?: string
    sessionId?: string
    attachedDocIds?: string[]
    /** Documents attached to a recent message, sent again with a follow-up. */
    earlierDocIds?: string[]
    /** Cloudflare Turnstile token — required for signed-out visitors. */
    turnstileToken?: string | null
    /** Server-issued pass from an earlier solved challenge; replaces the token. */
    anonPass?: string | null
    /** Why there is no token (the widget's error code, "timeout"), for the failure log. */
    turnstileError?: string | null
    /** Signed-out visitors: where the visit came from (lib/attribution.ts), for the guest funnel. */
    source?: Record<string, string> | null
  },
  legacyOnChunk?: (text: string) => void,
  legacyOnDone?: (metadata: AgentDoneMetadata) => void,
  handlers?: StreamHandlers,
): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (options?.token) headers['Authorization'] = `Bearer ${options.token}`

  const res = await fetch(`${API_URL}/api/chat/stream`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      query: question,
      model: options?.model,
      top_k: options?.top_k,
      web_search: options?.webSearch ?? false,
      history: options?.history,
      user_id: options?.userId,
      session_id: options?.sessionId,
      attached_doc_ids: options?.attachedDocIds,
      earlier_doc_ids: options?.earlierDocIds?.length ? options.earlierDocIds : undefined,
      turnstile_token: options?.turnstileToken ?? undefined,
      anon_pass: options?.anonPass ?? undefined,
      turnstile_error: options?.turnstileError ?? undefined,
      source: options?.source ?? undefined,
    }),
  })

  if (!res.ok) {
    // Friendly, recognizable messages so callers can show them verbatim.
    let detail = ''
    try {
      detail = ((await res.json()) as { detail?: string })?.detail || ''
    } catch {
      // non-JSON error body; fall through to the generic messages
    }
    // 409 = this exact question is already being answered on the server. The
    // caller waits for the running answer instead of asking for it twice.
    if (res.status === 409) throw new AlreadyAnswering(detail)
    // 402 = the free trial for signed-out visitors is used up for today.
    if (res.status === 402)
      throw new Error(detail || 'You have used your free questions for today. Please sign in to keep going — it is free.')
    // 401/403 = not signed in, or the browser check could not be verified.
    if (res.status === 401 || res.status === 403)
      throw new Error(detail || 'Please sign in to chat with Levy.')
    if (res.status === 429)
      throw new Error(detail || 'Levy is handling a lot of requests right now. Please wait a moment and try again.')
    throw new Error(`API error: ${res.status}`)
  }

  handlers?.onAccepted?.()

  const reader = res.body?.getReader()
  if (!reader) throw new Error('No response body')

  const decoder = new TextDecoder()
  let buffer = ''

  // Sources accumulator - emitted as a single block when the run ends.
  let dbSources: ChunkUsed[] = []
  let webSources: WebSource[] = []
  let lastTiming: Record<string, number> | undefined
  let lastUsage: AgentDoneMetadata['usage']
  let lastIterations: number | undefined
  let lastModel: string | undefined

  while (true) {
    const { done, value } = await reader.read()
    if (done) break

    buffer += decoder.decode(value, { stream: true })
    const lines = buffer.split('\n')
    buffer = lines.pop() || ''

    for (const line of lines) {
      if (!line.startsWith('data: ')) continue
      const data = line.slice(6)
      if (data === '[DONE]') continue
      let parsed: Record<string, unknown>
      try {
        parsed = JSON.parse(data)
      } catch {
        continue
      }
      switch (parsed.type) {
        case 'scope':
          if (parsed.scope && typeof parsed.scope === 'object') handlers?.onScope?.(parsed.scope as ScopeNote)
          break
        case 'citation_audit':
          handlers?.onCitationAudit?.((parsed.citations as CitationVerdict[]) ?? [])
          break
        case 'saved':
          handlers?.onSaved?.(parsed.message_id as string)
          break
        case 'run':
          if (typeof parsed.run_id === 'string') handlers?.onRun?.(parsed.run_id)
          break
        case 'trial':
          handlers?.onTrial?.({
            remaining: Number(parsed.remaining ?? 0),
            limit: Number(parsed.limit ?? 0),
            pass: typeof parsed.pass === 'string' ? parsed.pass : undefined,
          })
          break
        case 'thinking':
          handlers?.onThinking?.()
          break
        case 'token':
          legacyOnChunk?.(parsed.content as string)
          handlers?.onToken?.(parsed.content as string)
          break
        case 'tool_call':
          handlers?.onToolCall?.(parsed as unknown as ToolCallEvent)
          break
        case 'tool_result':
          handlers?.onToolResult?.(parsed as unknown as ToolResultEvent)
          if ((parsed as { artifact?: ArtifactView }).artifact) {
            handlers?.onArtifact?.((parsed as { artifact: ArtifactView }).artifact)
          }
          break
        case 'artifact':
          handlers?.onArtifact?.(parsed.artifact as ArtifactView)
          break
        case 'compaction':
          handlers?.onCompaction?.(parsed as unknown as CompactionEvent)
          break
        case 'template_suggestion':
          handlers?.onTemplateSuggestion?.(parsed as unknown as TemplateSuggestionEvent)
          break
        case 'entitlement_breakdown':
          handlers?.onEntitlementBreakdown?.(parsed as unknown as EntitlementBreakdownEvent)
          break
        case 'case_law':
          handlers?.onCaseLaw?.(parsed as unknown as CaseLawEvent)
          break
        case 'cheat_sheet':
          handlers?.onCheatSheet?.(parsed as unknown as CheatSheetEvent)
          break
        case 'quiz':
          handlers?.onQuiz?.(parsed as unknown as QuizEvent)
          break
        case 'diagram':
          handlers?.onDiagram?.(parsed as unknown as DiagramEvent)
          break
        case 'ask_user':
          handlers?.onAskUser?.(parsed as unknown as AskUserEvent)
          break
        case 'application_plan':
          handlers?.onApplicationPlan?.(parsed as unknown as ApplicationPlanEvent)
          break
        case 'sources':
          dbSources = ((parsed.db as ChunkUsed[]) ?? (parsed.chunks_used as ChunkUsed[]) ?? [])
          webSources = (parsed.web as WebSource[]) ?? []
          break
        case 'done':
          lastTiming = parsed.timing as Record<string, number>
          lastUsage = parsed.usage as AgentDoneMetadata['usage']
          lastIterations = parsed.iterations as number | undefined
          lastModel = parsed.model as string | undefined
          break
        case 'error':
          handlers?.onError?.(String(parsed.message ?? 'unknown error'))
          break
      }
    }
  }

  const meta: AgentDoneMetadata = {
    chunks_used: dbSources,
    web_sources: webSources,
    timing: lastTiming ?? {},
    iterations: lastIterations,
    usage: lastUsage,
    model: lastModel,
  }
  legacyOnDone?.(meta)
  handlers?.onDone?.(meta)
}

// IRAC Brief Generation
export interface BriefCitation {
  act: string
  section: string
  page: number
}

export interface BriefResponse {
  issue: string
  rule: string
  application: string
  conclusion: string
  citations: BriefCitation[]
}

export async function generateBrief(
  messages: Array<{ role: string; content: string }>,
  token?: string
): Promise<BriefResponse> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${API_URL}/api/brief/generate`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ messages }),
  })
  if (!res.ok) throw new Error(`Brief generation error: ${res.status}`)
  return res.json()
}

/**
 * Promote an inline-tier document to full RAG (chunk + embed in place, no new
 * document_id). Used by the "Save to library" affordance on attachment chips.
 */
export async function promoteDocument(
  documentId: string,
  token?: string,
): Promise<{ status: string; document_id: string; chunks_created: number }> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`
  const res = await fetch(`${API_URL}/api/documents/${documentId}/promote`, {
    method: 'POST',
    headers,
  })
  if (!res.ok) throw new Error((await res.text()) || `promote ${res.status}`)
  return res.json()
}

export async function exportBrief(
  brief: BriefResponse,
  format: 'pdf' | 'docx',
  token?: string,
  title = 'Legal Brief',
): Promise<void> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`

  const res = await fetch(`${API_URL}/api/brief/export`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ ...brief, format, title }),
  })
  if (!res.ok) throw new Error(`Brief export error: ${res.status}`)

  const blob = await res.blob()
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `${title.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase() || 'legal-brief'}.${format}`
  document.body.appendChild(a)
  a.click()
  a.remove()
  URL.revokeObjectURL(url)
}

export type { ChatResponse, ChunkUsed, SearchResult, SearchResponse, DocumentInfo, DocumentsResponse }

/** The page a section starts on, or undefined when the library cannot place it. */
export async function getSectionPage(documentId: string, section: string): Promise<number | undefined> {
  try {
    const res = await fetch(`${API_URL}/api/documents/${encodeURIComponent(documentId)}/section-page?section=${encodeURIComponent(section)}`, {
      headers: await authHeaders(),
    })
    if (!res.ok) return undefined
    const page = (await res.json())?.page
    return typeof page === 'number' && page > 0 ? page : undefined
  } catch {
    return undefined
  }
}

export interface SupportFlag { key: string; label: string; why: string }

/** Ask whether each cited passage says what its sentence says. Saved on the message; silent on any failure. */
export async function checkSupport(messageId: string, claims: import('@/lib/support-claims').SupportClaim[]): Promise<SupportFlag[]> {
  try {
    const res = await fetch(`${API_URL}/api/messages/${encodeURIComponent(messageId)}/support-check`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(await authHeaders()) },
      body: JSON.stringify({ claims }),
    })
    if (!res.ok) return []
    const data = await res.json()
    return Array.isArray(data?.flags) ? data.flags : []
  } catch {
    return []
  }
}

