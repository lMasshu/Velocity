import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'io.ionic.starter',
  appName: 'mobile-ionic',
  webDir: 'dist',
  android: {
    allowMixedContent: process.env.STRIDE_ANDROID_LOCAL_API === '1',
  },
};

export default config;
