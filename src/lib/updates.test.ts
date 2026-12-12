import { describe, expect, it } from "vitest";
import { isNewer, pickAsset } from "./updates";

describe("update check", () => {
  it("compares versions numerically", () => {
    expect(isNewer("2.1.0", "2.0.9")).toBe(true);
    expect(isNewer("v2.10.0", "2.9.1")).toBe(true);
    expect(isNewer("2.1.0", "2.1.0")).toBe(false);
    expect(isNewer("2.0.9", "2.1.0")).toBe(false);
  });
  it("picks the asset for the platform", () => {
    const a = (name: string) => ({ name, browser_download_url: `https://github.com/o/r/releases/download/v2.1.0/${name}` });
    const assets = [a("UniManager_2.1.0_x64_en-US.msi"), a("UniManager_2.1.0_x64-setup.exe"), a("UniManager_2.1.0_x64_portable.exe"), a("UniManager_2.1.0_universal.dmg"), a("UniManager-2.1.0.apk"), a("UniManager-2.1.0.aab")];
    expect(pickAsset(assets, "installer")?.name).toBe("UniManager_2.1.0_x64-setup.exe");
    expect(pickAsset(assets, "portable")?.name).toBe("UniManager_2.1.0_x64_portable.exe");
    expect(pickAsset(assets, "macos")?.name).toBe("UniManager_2.1.0_universal.dmg");
    expect(pickAsset(assets, "android")?.name).toBe("UniManager-2.1.0.apk");
    expect(pickAsset(assets, "ios")).toBeNull();
  });
});
