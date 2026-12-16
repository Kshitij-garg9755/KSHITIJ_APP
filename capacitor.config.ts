import type { CapacitorConfig } from "@capacitor/cli";

const liveServerUrl = process.env.CAPACITOR_SERVER_URL;
const useNativeHttp = Boolean(process.env.VITE_API_BASE_URL);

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
  ...(useNativeHttp
    ? {
        plugins: {
          CapacitorHttp: {
            enabled: true,
          },
          KshitijNetwork: {
            apiBaseUrl: process.env.VITE_API_BASE_URL,
          },
        },
      }
    : {}),
};

export default config;
