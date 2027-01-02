// App Store numbers of the apps: the digits after « id » in their address
// (https://apps.apple.com/app/id1234567890). Empty: the site says that the app
// is coming soon.
const APPS = {
  ios: "",
  mac: "",
};

/** Address of the app for "ios" or "mac", or "" before its publication. */
export function appStoreUrl(kind) {
  return /^\d{6,12}$/.test(APPS[kind] || "") ? `https://apps.apple.com/app/id${APPS[kind]}` : "";
}
