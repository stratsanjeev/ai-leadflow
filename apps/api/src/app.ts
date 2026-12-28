import express, { Express, Request, Response } from 'express';
import cors from 'cors';
import { HealthCheckResponse } from '@ai-leadflow/shared';
import { errorHandler } from './middleware/errors.js';
import { orgRouter } from './routes/orgs.js';
import { authRouter } from './routes/auth.js';
import { leadRouter } from './routes/leads.js';
import { publicRouter } from './routes/public.js';
import { aiRouter } from './routes/ai.js';
import { approvalsRouter } from './routes/approvals.js';
import { automationsRouter } from './routes/automations.js';
import { analyticsRouter } from './routes/analytics.js';
import type { AppEnv } from './config/env.js';

export function createApp(env?: AppEnv): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req,res,next)=>{
    res.set('Cache-Control','no-store');
    if(app.locals.cloudflareIngress)res.on('finish',()=>{
      if(res.statusCode>=500)console.error(JSON.stringify({event:'api_error',status:res.statusCode}));
    });
    next();
  });

  const allowedOrigins = env?.corsOrigin
    ?? (process.env.CORS_ORIGIN ? process.env.CORS_ORIGIN.split(',').map((o) => o.trim()).filter(Boolean) : ['http://localhost:5173']);
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
    }),
  );

  app.use(express.json({ limit: '100kb' }));

  // Health-check endpoint
  app.get('/health', (_req: Request, res: Response) => {
    const payload: HealthCheckResponse = {
      status: 'ok',
      timestamp: new Date().toISOString(),
      service: 'ai-leadflow-api',
      version: '0.1.0',
    };
    res.status(200).json(payload);
  });

  // API routes
  app.use('/api/auth', authRouter);
  app.use('/api/orgs', orgRouter);
  app.use('/api/leads', leadRouter);
  app.use('/api/public', publicRouter);
  app.use('/api', aiRouter);
  app.use('/api/approvals', approvalsRouter);
  app.use('/api/automations', automationsRouter);
app.use('/api/analytics', analyticsRouter);

  // 404 for unmatched /api routes
  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'Endpoint not found' } });
  });

  // Centralized error handling (must be last)
  app.use(errorHandler);

  return app;
}
