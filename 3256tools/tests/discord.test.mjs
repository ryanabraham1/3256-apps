import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  crossPostBody,
  modalValues,
  postModal,
  postModalId,
  readLinkToken,
  readPostModalId,
  signLinkToken,
  verifyDiscordRequest,
} from "../lib/discord.ts";

const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const publicHex = Buffer.from(publicKey.export({ format: "jwk" }).x, "base64url").toString("hex");
const now = 1_800_000_000;
const signed = (ts, body) => sign(null, Buffer.from(ts + body), privateKey).toString("hex");

test("accepts only requests Discord signed, recently", () => {
  const body = '{"type":1}';
  const ts = String(now);
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, body, now), true);
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, '{"type":2}', now), false, "tampered body");
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), String(now + 1), body, now), false, "other timestamp");
  assert.equal(verifyDiscordRequest(publicHex, signed(ts, body), ts, body, now + 600), false, "replayed later");
  assert.equal(verifyDiscordRequest(publicHex, null, ts, body, now), false);
  assert.equal(verifyDiscordRequest(publicHex, "00".repeat(64), ts, body, now), false);
  assert.equal(verifyDiscordRequest("nope", signed(ts, body), ts, body, now), false);
});

test("link tokens prove the Discord user and expire", () => {
  const claim = { id: "123456789012345678", name: "Ryan" };
  const token = signLinkToken("secret", claim, now);
  assert.deepEqual(readLinkToken("secret", token, now + 60), claim);
  assert.equal(readLinkToken("other", token, now), null, "wrong secret");
  assert.equal(readLinkToken("secret", token, now + 16 * 60), null, "expired");
  const [payload, mac] = token.split(".");
  const forged = Buffer.from(JSON.stringify({ d: "999999999999999999", n: "x", e: now + 900 })).toString("base64url");
  assert.equal(readLinkToken("secret", `${forged}.${mac}`, now), null, "swapped payload");
  assert.equal(readLinkToken("secret", `${payload}.${mac}.x`, now), null);
  assert.equal(readLinkToken("secret", "garbage", now), null);
});

test("the cross-post modal round-trips its message and values", () => {
  const id = postModalId("111111111111111111", "222222222222222222");
  assert.deepEqual(readPostModalId(id), { messageId: "111111111111111111", authorId: "222222222222222222" });
  assert.equal(readPostModalId("post:abc:def"), null);
  assert.equal(readPostModalId("other:111111111111111111:222222222222222222"), null);

  const projects = Array.from({ length: 30 }, (_, n) => ({ id: `p${n}`, title: "x".repeat(150), status: "In progress" }));
  const modal = postModal(id, projects, "Swerve modules mounted");
  const [select, text] = modal.data.components.map((c) => c.component);
  assert.equal(select.options.length, 25, "Discord allows 25 options");
  assert.equal(select.options[0].label.length, 100);
  assert.equal(text.value, "Swerve modules mounted");
  assert.equal("value" in postModal(id, projects, "  ").data.components[1].component, false, "no empty prefill");

  assert.deepEqual(
    modalValues([
      { type: 18, component: { type: 3, custom_id: "project", values: ["p3"] } },
      { type: 18, component: { type: 4, custom_id: "text", value: "Done" } },
    ]),
    { project: "p3", text: "Done" },
  );
  assert.equal(
    crossPostBody("  Mounted \n", "https://discord.com/channels/1/2/3"),
    "Mounted\n\n[View on Discord](https://discord.com/channels/1/2/3)",
  );
});
