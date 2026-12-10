import { Hono } from 'hono';
import { AppError } from '../types';
import {
  cancelJupiterTriggerOrder,
  createJupiterTriggerOrder,
  listJupiterTriggerOrders,
  type JupiterTriggerEnv,
  type JupiterTriggerOptions,
} from '../services/jupiterTrigger';

export interface TriggerRouteDependencies {
  triggerOpts?: JupiterTriggerOptions;
}

async function parseJsonBody(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError(400, 'INVALID_JSON', 'Request body must be valid JSON');
  }
}

export function createTriggerRouter(opts: JupiterTriggerOptions = {}) {
  const router = new Hono<{ Bindings: JupiterTriggerEnv }>();

  router.post('/api/trade/trigger/create', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const result = await createJupiterTriggerOrder(raw, c.env ?? ({} as JupiterTriggerEnv), opts);
    return c.json(result, 200);
  });

  router.get('/api/trade/trigger/orders', async (c) => {
    const wallet = c.req.query('wallet')?.trim() ?? '';
    if (!wallet) {
      throw new AppError(400, 'MISSING_WALLET', 'Query parameter "wallet" is required');
    }
    const result = await listJupiterTriggerOrders(wallet, c.env ?? ({} as JupiterTriggerEnv), opts);
    return c.json(result, 200);
  });

  router.post('/api/trade/trigger/cancel', async (c) => {
    const raw = await parseJsonBody(c.req.raw);
    const result = await cancelJupiterTriggerOrder(raw, c.env ?? ({} as JupiterTriggerEnv), opts);
    return c.json(result, 200);
  });

  return router;
}
