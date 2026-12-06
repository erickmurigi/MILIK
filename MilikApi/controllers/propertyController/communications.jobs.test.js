import { describe, it, expect, vi, beforeEach } from "vitest";
import mongoose from "mongoose";

vi.mock("../../services/communicationService.js", () => ({
  getAvailableTemplates: vi.fn(),
  getCommunicationPermissionTarget: () => ({ moduleKey: "propertyManagement", resource: "tenants" }),
  getSmsLogs: vi.fn(),
  resendSmsLog: vi.fn(),
  previewCommunication: vi.fn(),
  toPublicCommunicationResult: (r) => r,
  sendCommunication: vi.fn(async () => ({ summary: { sentCount: 11, failedCount: 0 } })),
  sendTestSms: vi.fn(),
  sendTestEmail: vi.fn(),
}));
vi.mock("../../utils/permissionControl.js", async (importOriginal) => ({
  ...(await importOriginal()),
  hasCompanyActionPermission: () => true,
}));

const { sendCommunicationController, getCommunicationJobStatusController } = await import("./communications.js");
const { sendCommunication } = await import("../../services/communicationService.js");
const { callController } = await import("../../test/callController.js");

const waitFor = async (check, timeoutMs = 5000) => {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("timed out");
};

describe("bulk communication send via job queue (fallback mode)", () => {
  const businessId = String(new mongoose.Types.ObjectId());
  const otherBusinessId = String(new mongoose.Types.ObjectId());
  const user = { _id: String(new mongoose.Types.ObjectId()), company: businessId };

  beforeEach(() => {
    delete process.env.REDIS_URL;
    sendCommunication.mockClear();
  });

  it("responds 202 with the existing shape plus a jobId, then sends in the background", async () => {
    const recordIds = Array.from({ length: 11 }, () => String(new mongoose.Types.ObjectId()));
    const { statusCode, payload } = await callController(sendCommunicationController, {
      user,
      body: { business: businessId, contextType: "tenant", channel: "sms", templateKey: "rent_reminder", recordIds },
    });
    expect(statusCode).toBe(202);
    expect(payload).toMatchObject({ queued: true, count: 11 });
    expect(payload.message).toContain("in the background");
    expect(payload.jobId).toMatch(/^local__communications\.bulkSend__/);

    const status = await waitFor(async () => {
      const res = await callController(getCommunicationJobStatusController, { user, params: { jobId: payload.jobId } });
      return res.payload?.data?.state === "completed" ? res.payload.data : null;
    });
    expect(status.result).toEqual({ summary: { sentCount: 11, failedCount: 0 } });
    expect(sendCommunication).toHaveBeenCalledTimes(1);
    expect(sendCommunication.mock.calls[0][0]).toMatchObject({ businessId, channel: "sms", recordIds });

    // another company's user cannot read the job
    const outsider = { _id: String(new mongoose.Types.ObjectId()), company: otherBusinessId };
    const denied = await callController(getCommunicationJobStatusController, { user: outsider, params: { jobId: payload.jobId } });
    expect(denied.statusCode).toBe(404);
  });

  it("keeps small sends synchronous", async () => {
    const recordIds = [String(new mongoose.Types.ObjectId())];
    const { statusCode, payload } = await callController(sendCommunicationController, {
      user,
      body: { business: businessId, contextType: "tenant", channel: "sms", templateKey: "rent_reminder", recordIds },
    });
    expect(statusCode).toBe(200);
    expect(payload).toEqual({ summary: { sentCount: 11, failedCount: 0 } });
  });
});
