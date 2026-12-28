import { dispatch } from './handler.ts';
const env = Deno.env.toObject();
Deno.serve((req) => dispatch(req, env));
