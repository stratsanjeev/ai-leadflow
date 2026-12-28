import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'vite';

function isPublic(key: string) {
  if (key.startsWith('sb_publishable_')) return true;
  try {
    return JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString()).role === 'anon';
  } catch {
    return false;
  }
}
export default defineConfig({
  build: {
    rolldownOptions: {
      output: { codeSplitting: { groups: [{ name: 'supabase', test: /node_modules[\\/]@supabase[\\/]/ }] } },
    },
  },
  plugins: [
    react(),
    tailwindcss(),
    {
      name: 'public-configuration',
      configResolved(config) {
        const key = config.env.VITE_SUPABASE_ANON_KEY;
        if (key && !isPublic(key))
          throw new Error('Use a Supabase publishable or anon key for VITE_SUPABASE_ANON_KEY.');
        for (const name of Object.keys(config.env)) {
          if (
            name.startsWith('VITE_') &&
            !['VITE_SUPABASE_ANON_KEY', 'VITE_API_BASE_URL', 'VITE_SUPABASE_URL', 'VITE_SERVICES_PAUSED'].includes(name)
          )
            throw new Error(
              'Unexpected VITE variable. Only public API and Supabase configuration is allowed.',
            );
        }
      },
    },
  ],
});
