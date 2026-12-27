import dotenv from 'dotenv';
import { createApp } from './app.js';
import { validateEnv } from './config/env.js';

dotenv.config();

// Fail fast on missing/insecure configuration before serving any traffic.
const env = validateEnv();

const app = createApp(env);

app.listen(env.port, () => {
  console.log(`🚀 AI LeadFlow API listening on http://localhost:${env.port}`);
  console.log(`   Health check: http://localhost:${env.port}/health`);
});