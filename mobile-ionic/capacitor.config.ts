import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.ionic.starter',
  appName: 'mobile-ionic',
  webDir: 'dist',
  android: {
    allowMixedContent: process.env.STRIDE_ANDROID_LOCAL_API === '1',
    // Requis par @capgo/background-geolocation : sans lui, Android coupe les positions
    // au bout de 5 minutes d'appli en arrière-plan.
    useLegacyBridge: true,
  },
};

export default config;
