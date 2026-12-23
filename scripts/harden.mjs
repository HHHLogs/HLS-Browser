import { FuseV1Options, FuseVersion, flipFuses } from "@electron/fuses";

// Switches built into the released program itself. Must run before signing.
export const fuses = {
  // The browser cannot be used to run someone else's script under its name.
  [FuseV1Options.RunAsNode]: false,
  [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false,
  [FuseV1Options.EnableNodeCliInspectArguments]: false,
  // Cookies on disk are encrypted with the Windows account key (DPAPI).
  [FuseV1Options.EnableCookieEncryption]: true,
  // A replaced or modified app.asar does not start.
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true,
  [FuseV1Options.OnlyLoadAppFromAsar]: true,
  [FuseV1Options.LoadBrowserProcessSpecificV8Snapshot]: false,
  // The interface is loaded from the package over file://.
  [FuseV1Options.GrantFileProtocolExtraPrivileges]: true,
};
export function harden(file) {
  return flipFuses(file, { version: FuseVersion.V1, ...fuses });
}
