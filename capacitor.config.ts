import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'app.bismarck.incidents',
  appName: 'Bismarck Incidents',
  webDir: 'dist',
  server: { androidScheme: 'https' },
};

export default config;
