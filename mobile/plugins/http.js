const { withAndroidManifest, withInfoPlist } = require("expo/config-plugins");

/** Lets a test build talk to a server without https. Off in every real build. */
module.exports = (config, { allow }) => {
  config = withAndroidManifest(config, (c) => {
    const app = c.modResults.manifest.application[0];
    if (allow) app.$["android:usesCleartextTraffic"] = "true";
    else delete app.$["android:usesCleartextTraffic"];
    return c;
  });
  return withInfoPlist(config, (c) => {
    c.modResults.NSAppTransportSecurity = { NSAllowsArbitraryLoads: !!allow, NSAllowsLocalNetworking: !!allow };
    return c;
  });
};
