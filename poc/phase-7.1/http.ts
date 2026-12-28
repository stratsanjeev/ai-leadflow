// Local Cloudflare workerd experiment. No public routes or deployment configuration.
import { httpServerHandler } from 'cloudflare:node';
import { createApp } from '../../apps/api/src/app.js';

if (process.env.SUPABASE_URL !== 'http://127.0.0.1:55772') throw Error('Local fixture required');
createApp().listen(3000);
export default httpServerHandler({ port: 3000 });
