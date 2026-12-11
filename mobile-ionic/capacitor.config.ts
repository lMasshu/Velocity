import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.ionic.starter',
  appName: 'Velocity',
  webDir: 'dist',
  android: {
    // Capacitor peut journaliser le contenu des appels au bridge, dont les identifiants.
    loggingBehavior: 'none',
    allowMixedContent: process.env.STRIDE_ANDROID_LOCAL_API === '1',
    // Requis par @capgo/background-geolocation : sans lui, Android coupe les positions
    // au bout de 5 minutes d'appli en arrière-plan.
    useLegacyBridge: true,
  },
};

export default config;
