import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { AppContext } from '../context.js';
import { badRequest } from '../errors.js';
import { parse, requireCompanyId, requireUser } from '../http.js';
import { cancelShipment, confirmShipment, discardShipment } from '../services/shipmentBilling.js';
import {
  createShipment,
  deliveryCounts,
  getShipment,
  listRows,
  listShipments,
  publicShipment,
} from '../services/shipments.js';

const idParam = z.object({ id: z.coerce.number().int().positive() });
const confirmBody = z.object({
  includeDuplicates: z.boolean().default(false),
  acceptSegments: z.boolean().default(false),
  /** Fecha y hora de salida (hora de Venezuela si no trae zona); vacío = inmediato. */
  scheduledAt: z.string().trim().min(1).optional(),
});
const rowsQuery = z.object({
  state: z.enum(['valid', 'invalid', 'duplicate', 'blacklisted']).default('valid'),
  limit: z.coerce.number().int().min(1).max(500).default(100),
  offset: z.coerce.number().int().min(0).default(0),
});

export const shipmentRoutes =
  (ctx: AppContext): FastifyPluginAsync =>
  async (app) => {
    // Sube el Excel; responde enseguida con el envío en "validating" y la validación sigue en segundo plano.
    app.post('/api/shipments', async (req, reply) => {
      const companyId = requireCompanyId(req);
      const user = requireUser(req);
      if (!req.isMultipart()) throw badRequest('Envíe el archivo como multipart/form-data');
      let file: { name: string; buffer: Buffer } | null = null;
      const fields: Record<string, string> = {};
      for await (const part of req.parts()) {
        if (part.type === 'file') {
          if (file) {
            await part.toBuffer();
            continue;
          }
          let buffer: Buffer;
          try {
            buffer = await part.toBuffer();
          } catch (err) {
            if ((err as { code?: string }).code === 'FST_REQ_FILE_TOO_LARGE')
              throw badRequest(
                `El archivo supera el máximo de ${ctx.config.MAX_UPLOAD_MB} MB`,
                'file_too_large',
              );
            throw err;
          }
          file = { name: part.filename, buffer };
        } else if (typeof part.value === 'string') {
          fields[part.fieldname] = part.value;
        }
      }
      if (!file) throw badRequest('Falta el archivo Excel');
      const shipment = await createShipment(ctx, {
        companyId,
        userId: user.id,
        fileName: file.name,
        buffer: file.buffer,
        externalRef: fields.externalRef,
        category: fields.category,
        ip: req.ip,
      });
      return reply.status(202).send(publicShipment(shipment));
    });

    app.get('/api/shipments', async (req) => listShipments(ctx, requireCompanyId(req)));

    app.get('/api/shipments/:id', async (req) => {
      const companyId = requireCompanyId(req);
      const { id } = parse(idParam, req.params);
      const shipment = await getShipment(ctx, companyId, id);
      const delivery = (await deliveryCounts(ctx, [id])).get(id) ?? null;
      return { ...publicShipment(shipment), delivery };
    });

    app.get('/api/shipments/:id/rows', async (req) => {
      const companyId = requireCompanyId(req);
      const { id } = parse(idParam, req.params);
      const q = parse(rowsQuery, req.query);
      await getShipment(ctx, companyId, id);
      return listRows(ctx, id, q.state, q.limit, q.offset);
    });

    app.post('/api/shipments/:id/confirm', async (req) => {
      const companyId = requireCompanyId(req);
      const user = requireUser(req);
      const { id } = parse(idParam, req.params);
      const body = parse(confirmBody, req.body ?? {});
      return confirmShipment(ctx, {
        companyId,
        userId: user.id,
        shipmentId: id,
        ip: req.ip,
        ...body,
      });
    });

    app.post('/api/shipments/:id/discard', async (req) => {
      const companyId = requireCompanyId(req);
      const user = requireUser(req);
      const { id } = parse(idParam, req.params);
      return discardShipment(ctx, { companyId, userId: user.id, shipmentId: id, ip: req.ip });
    });

    app.post('/api/shipments/:id/cancel', async (req) => {
      const companyId = requireCompanyId(req);
      const user = requireUser(req);
      const { id } = parse(idParam, req.params);
      return cancelShipment(ctx, { companyId, userId: user.id, shipmentId: id, ip: req.ip });
    });
  };
