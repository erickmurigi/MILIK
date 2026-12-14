// "Send test notification" must test the phone that asked, not whichever phone on the account
// happens to deliver first; older app builds (no token sent) still test every phone.
import { describe, it, expect, vi, beforeEach } from "vitest";

const sent = [];
vi.mock("expo-server-sdk", () => {
  class Expo {
    static isExpoPushToken(t) { return typeof t === "string" && t.startsWith("ExponentPushToken["); }
    chunkPushNotifications(m) { return [m]; }
    chunkPushNotificationReceiptIds(ids) { return ids.length ? [ids] : []; }
    async sendPushNotificationsAsync(chunk) { sent.push(...chunk.map((m) => m.to)); return chunk.map((_, i) => ({ status: "ok", id: `t${sent.length}-${i}` })); }
    async getPushNotificationReceiptsAsync(ids) { return Object.fromEntries(ids.map((id) => [id, { status: "ok" }])); }
  }
  return { Expo };
});

const { sendTestPush } = await import("./pushNotify.js");
const { default: PushToken } = await import("../models/PushToken.js");
const { createTestCompany, createTestUser } = await import("../test/factories.js");

describe("sendTestPush", () => {
  beforeEach(() => { sent.length = 0; });

  it("only tests the phone whose token is passed", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company });
    await PushToken.create([
      { token: "ExponentPushToken[phoneA]", user: user.id, company: company._id, platform: "android" },
      { token: "ExponentPushToken[phoneB]", user: user.id, company: company._id, platform: "android" },
    ]);

    const one = await sendTestPush(user.id, { token: "ExponentPushToken[phoneB]" });
    expect(sent).toEqual(["ExponentPushToken[phoneB]"]);
    expect(one).toMatchObject({ devices: 1, sent: 1, delivered: 1 });

    sent.length = 0;
    const all = await sendTestPush(user.id);
    expect(sent.sort()).toEqual(["ExponentPushToken[phoneA]", "ExponentPushToken[phoneB]"]);
    expect(all.devices).toBe(2);
  }, 20000);

  it("says this phone is not registered when its token is unknown", async () => {
    const company = await createTestCompany();
    const user = await createTestUser({ company });
    const res = await sendTestPush(user.id, { token: "ExponentPushToken[unknown]" });
    expect(res.devices).toBe(0);
    expect(res.errors[0]).toMatch(/This phone is not registered/);
    expect(sent).toEqual([]);
  });
});
