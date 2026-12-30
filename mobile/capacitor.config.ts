import type { CapacitorConfig } from "@capacitor/cli";

const config: CapacitorConfig = {
  appId: "com.damacbigv.tiktokrecipestudio",
  appName: "TikTok Recipe Studio",
  webDir: "dist",
  server: {
    androidScheme: "https",
    iosScheme: "capacitor",
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    buildOptions: {
      releaseType: "AAB",
    },
  },
  ios: {
    contentInset: "automatic",
    preferredContentMode: "mobile",
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
    },
  },
};

export default config;
