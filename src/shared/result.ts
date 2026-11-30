export type ErrorCode =
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'VALIDATION_ERROR'
  | 'CONFIG_ERROR'
  | 'IMAP_ERROR'
  | 'SMTP_ERROR'
  | 'DAV_ERROR'
  | 'STORAGE_ERROR'
  | 'INTERNAL_ERROR'

export interface AppError {
  code: ErrorCode
  message: string
  details?: Record<string, unknown>
}

export type OkResult<T> = {readonly ok: true; readonly data: T}
export type ErrResult<E = AppError> = {readonly ok: false; readonly error: E}
export type Result<T, E = AppError> = OkResult<T> | ErrResult<E>

export function ok<T>(data: T): OkResult<T> {
  return {ok: true, data}
}

export function err(code: ErrorCode, message: string, details?: Record<string, unknown>): ErrResult<AppError> {
  return {
    ok: false,
    error: details === undefined ? {code, message} : {code, message, details},
  }
}

export function statusForError(code: ErrorCode): 400 | 401 | 403 | 404 | 500 | 502 {
  switch (code) {
    case 'VALIDATION_ERROR':
      return 400
    case 'UNAUTHORIZED':
      return 401
    case 'FORBIDDEN':
      return 403
    case 'NOT_FOUND':
      return 404
    case 'IMAP_ERROR':
    case 'SMTP_ERROR':
    case 'DAV_ERROR':
      return 502
    case 'CONFIG_ERROR':
    case 'STORAGE_ERROR':
    case 'INTERNAL_ERROR':
      return 500
  }
}
