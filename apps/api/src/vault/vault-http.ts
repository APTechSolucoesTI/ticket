import { json, type RequestHandler } from 'express';

const parse = json({ limit: '128kb' });

export const vaultHttp: RequestHandler = (request, response, next) => {
  response.setHeader('Cache-Control', 'private, no-store');
  // Conditional requests must never turn a fresh disclosure into a cache hit.
  delete request.headers['if-none-match'];
  delete request.headers['if-modified-since'];
  const multipartUpload =
    (request.method === 'POST' &&
      /^\/entries\/with-attachments\/?$/.test(request.path)) ||
    (request.method === 'PATCH' &&
      /^\/entries\/[^/]+\/with-attachments\/?$/.test(request.path));
  if (multipartUpload && request.is('multipart/form-data')) {
    next(); // The guarded route runs the bounded multipart parser.
    return;
  }
  if (request.is('application/json') === false) {
    response.status(415).json({ message: 'Envie os dados do cofre em JSON.' });
    return;
  }
  parse(request, response, (error?: unknown) => {
    if (error) {
      const tooLarge =
        typeof error === 'object' && 'status' in error && error.status === 413;
      response.status(tooLarge ? 413 : 400).json({
        message: tooLarge
          ? 'Dados da credencial acima do limite.'
          : 'Dados inválidos para esta operação do cofre.',
      });
      return;
    }
    next();
  });
};
