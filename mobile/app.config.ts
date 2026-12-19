import type { ExpoConfig } from "expo/config";

// Change this to a name of your own before the first real build: the stores know an
// app by it forever. It can also come from the environment.
const APP_ID = process.env.POTS_APP_ID ?? "com.example.pots";

// Only for trying the app against a server on this computer, which has no https.
const allowHttp = process.env.POTS_ALLOW_HTTP === "1";

const bodoni = "node_modules/@expo-google-fonts/bodoni-moda";
const instrument = "node_modules/@expo-google-fonts/instrument-sans";

const config: ExpoConfig = {
  name: "Pots",
  slug: "pots",
  version: "1.0.0",
  orientation: "portrait",
  scheme: "pots",
  icon: "./assets/icon.png",
  userInterfaceStyle: "automatic",
  backgroundColor: "#F4EEE0",
  platforms: ["ios", "android"],
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: false,
    config: { usesNonExemptEncryption: false },
  },
  android: {
    package: APP_ID,
    // The phone's copy of your pots never goes into Google's backup.
    allowBackup: false,
    adaptiveIcon: {
      backgroundColor: "#2E2744",
      foregroundImage: "./assets/android-foreground.png",
      monochromeImage: "./assets/android-monochrome.png",
    },
    blockedPermissions: [
      "android.permission.SYSTEM_ALERT_WINDOW",
      "android.permission.READ_EXTERNAL_STORAGE",
      "android.permission.WRITE_EXTERNAL_STORAGE",
      // Asked for by expo-screen-capture, for noticing screenshots on older phones. Its other
      // one, DETECT_SCREEN_CAPTURE, has to stay: without it the app stops as it starts.
      "android.permission.READ_MEDIA_IMAGES",
    ],
  },
  extra: {
    // The server a new phone signs in to. Empty asks for the address instead.
    server: process.env.POTS_SERVER ?? "",
    // Expo's cloud builds look for this. Building on your own computer doesn't need it.
    ...(process.env.EAS_PROJECT_ID ? { eas: { projectId: process.env.EAS_PROJECT_ID } } : {}),
  },
  plugins: [
    "expo-router",
    ["expo-splash-screen", { backgroundColor: "#2E2744", image: "./assets/splash.png", imageWidth: 120 }],
    [
      "expo-font",
      {
        // The iPhone has New York and San Francisco; Android gets the web's two fonts.
        android: {
          fonts: [
            {
              fontFamily: "Bodoni",
              fontDefinitions: [
                { path: `${bodoni}/500Medium/BodoniModa_500Medium.ttf`, weight: 500 },
                { path: `${bodoni}/600SemiBold/BodoniModa_600SemiBold.ttf`, weight: 600 },
              ],
            },
            {
              fontFamily: "Instrument",
              fontDefinitions: [
                { path: `${instrument}/400Regular/InstrumentSans_400Regular.ttf`, weight: 400 },
                { path: `${instrument}/500Medium/InstrumentSans_500Medium.ttf`, weight: 500 },
                { path: `${instrument}/600SemiBold/InstrumentSans_600SemiBold.ttf`, weight: 600 },
              ],
            },
          ],
        },
      },
    ],
    ["expo-sqlite", { useSQLCipher: true, enableFTS: false }],
    "expo-secure-store",
    ["expo-local-authentication", { faceIDPermission: "Unlock Pots with Face ID" }],
    [
      "@react-native-community/datetimepicker",
      { android: { datePicker: { colorAccent: { light: "#2E2744", dark: "#B991FF" } } } },
    ],
    "expo-background-task",
    "expo-web-browser",
    [
      "expo-widgets",
      {
        enableAndroid: true,
        groupIdentifier: `group.${APP_ID}`,
        widgets: [
          {
            name: "PotsLeft",
            displayName: "Pots left",
            description: "What's left in your pots this month.",
            ios: { supportedFamilies: ["systemSmall", "systemMedium"] },
            android: { targetCellWidth: 4, targetCellHeight: 2, resizeMode: "both" },
          },
          {
            name: "LeftThisMonth",
            displayName: "Left this month",
            description: "What's left across every pot.",
            ios: { supportedFamilies: ["accessoryRectangular", "accessoryCircular"] },
            android: { targetCellWidth: 2, targetCellHeight: 2, resizeMode: "both" },
          },
        ],
      },
    ],
    ["./plugins/http", { allow: allowHttp }],
  ],
  experiments: { typedRoutes: true, reactCompiler: true },
};

export default config;
