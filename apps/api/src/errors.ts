export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly extra?: Record<string, unknown>,
  ) {
    super(message);
  }
}

export const badRequest = (message: string, code = 'bad_request') =>
  new AppError(400, code, message);
export const unauthorized = (message = 'Credenciales inválidas') =>
  new AppError(401, 'unauthorized', message);
export const forbidden = (message = 'No tiene permiso para esta acción', code = 'forbidden') =>
  new AppError(403, code, message);
export const notFound = (message = 'No encontrado') => new AppError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict', extra?: Record<string, unknown>) =>
  new AppError(409, code, message, extra);

/** El usuario o el token quedaron guardados, pero el correo no salió: se puede reintentar. */
export const mailFailed = () =>
  new AppError(
    502,
    'mail_failed',
    'No se pudo enviar el correo. Verifique el servidor de correo y reintente con "Reenviar".',
  );
