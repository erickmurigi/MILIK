import { describe, it, expect } from "vitest";
import express from "express";
import http from "http";
import mongoose from "mongoose";
import PushToken from "../models/PushToken.js";
import pushTokenRoutes from "../routes/pushToken.js";

const post = async (path, body) => {
  const app = express().use(express.json()).use("/push", pushTokenRoutes);
  app.use((err, _req, res, _next) => res.status(err.status || 500).json({ message: err.message }));
  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, resolve));
  try {
    return (await fetch(`http://127.0.0.1:${server.address().port}/push${path}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    })).status;
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
};

describe("stopping notifications on a phone", () => {
  it("works after the session is gone, for that phone only", async () => {
    const owner = { user: new mongoose.Types.ObjectId(), company: new mongoose.Types.ObjectId() };
    await PushToken.create([{ ...owner, token: "ExponentPushToken[a]" }, { ...owner, token: "ExponentPushToken[b]" }]);

    expect(await post("/unregister", { token: { $ne: null } })).toBe(400);
    expect(await PushToken.countDocuments()).toBe(2);

    expect(await post("/unregister", { token: "ExponentPushToken[a]" })).toBe(200);
    expect((await PushToken.find().lean()).map((t) => t.token)).toEqual(["ExponentPushToken[b]"]);

    expect(await post("/register", { token: "ExponentPushToken[c]" })).toBe(401);
  });
});
