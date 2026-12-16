import type { CapacitorConfig } from "@capacitor/cli";

const liveServerUrl = process.env.CAPACITOR_SERVER_URL;

const config: CapacitorConfig = {
  appId: "com.kshitij.social",
  appName: "KSHITIJ",
  webDir: "dist",
  ...(liveServerUrl
    ? {
        server: {
          url: liveServerUrl,
          cleartext: liveServerUrl.startsWith("http://"),
        },
      }
    : {}),
};

export default config;
