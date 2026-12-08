import { describe, expect, it, beforeAll } from "vitest";
import { webcrypto } from "node:crypto";
import {
  MSG_KEY,
  MSG_NONE,
  MSG_READY,
  MSG_REQUEST,
  NEW_ORIGIN,
  OLD_ORIGIN,
  checkHandoffKey,
  isNoneMessage,
  isReadyMessage,
  parseRequestMessage,
} from "../../sealed-invoices/src/lib/keyHandoff";

async function makePair(): Promise<{ pub: string; priv: string }> {
  const pair = await webcrypto.subtle.generateKey(
    {
      name: "RSA-OAEP",
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
      hash: "SHA-256",
    },
    true,
    ["wrapKey", "unwrapKey"],
  );
  return {
    pub: JSON.stringify(await webcrypto.subtle.exportKey("jwk", pair.publicKey)),
    priv: JSON.stringify(await webcrypto.subtle.exportKey("jwk", pair.privateKey)),
  };
}

let mine: { pub: string; priv: string };
let other: { pub: string; priv: string };

beforeAll(async () => {
  mine = await makePair();
  other = await makePair();
});

const keyMsg = (userId: string, pub: string, priv: string) => ({
  type: MSG_KEY,
  userId,
  publicKeyJwk: pub,
  privateKeyJwk: priv,
});

describe("key handoff", () => {
  it("talks only between the two Envelo addresses", () => {
    expect(OLD_ORIGIN).toBe("https://envelo.online");
    expect(NEW_ORIGIN).toBe("https://envelo.in");
  });

  it("recognises its own messages and nothing else", () => {
    expect(isReadyMessage({ type: MSG_READY })).toBe(true);
    expect(isReadyMessage("ready")).toBe(false);
    expect(isNoneMessage({ type: MSG_NONE })).toBe(true);
    expect(parseRequestMessage({ type: MSG_REQUEST, userId: "user_1" })).toBe("user_1");
    expect(parseRequestMessage({ type: MSG_REQUEST, userId: "" })).toBeNull();
    expect(parseRequestMessage({ type: MSG_REQUEST, userId: 7 })).toBeNull();
    expect(parseRequestMessage({ type: MSG_READY, userId: "user_1" })).toBeNull();
    expect(parseRequestMessage(null)).toBeNull();
  });

  it("accepts the account's own registered key", () => {
    const r = checkHandoffKey(keyMsg("user_1", mine.pub, mine.priv), {
      userId: "user_1",
      registeredPublicKeyJwk: mine.pub,
    });
    expect(r).toEqual({ ok: true, publicKeyJwk: mine.pub, privateKeyJwk: mine.priv });
  });

  it("refuses a key for a different account", () => {
    const r = checkHandoffKey(keyMsg("user_2", mine.pub, mine.priv), {
      userId: "user_1",
      registeredPublicKeyJwk: mine.pub,
    });
    expect(r.ok).toBe(false);
  });

  it("refuses a valid key that isn't the one envelopes were sealed for", () => {
    const r = checkHandoffKey(keyMsg("user_1", other.pub, other.priv), {
      userId: "user_1",
      registeredPublicKeyJwk: mine.pub,
    });
    expect(r.ok).toBe(false);
  });

  it("refuses mismatched halves", () => {
    const r = checkHandoffKey(keyMsg("user_1", mine.pub, other.priv), {
      userId: "user_1",
      registeredPublicKeyJwk: mine.pub,
    });
    expect(r.ok).toBe(false);
  });

  it("refuses a public key passed off as the private half", () => {
    const r = checkHandoffKey(keyMsg("user_1", mine.pub, mine.pub), {
      userId: "user_1",
      registeredPublicKeyJwk: mine.pub,
    });
    expect(r.ok).toBe(false);
  });

  it("refuses junk and accounts with no registered key", () => {
    expect(checkHandoffKey(null, { userId: "user_1", registeredPublicKeyJwk: mine.pub }).ok).toBe(false);
    expect(
      checkHandoffKey(keyMsg("user_1", "{not json", mine.priv), {
        userId: "user_1",
        registeredPublicKeyJwk: mine.pub,
      }).ok,
    ).toBe(false);
    expect(
      checkHandoffKey(keyMsg("user_1", mine.pub, mine.priv), {
        userId: "user_1",
        registeredPublicKeyJwk: null,
      }).ok,
    ).toBe(false);
  });
});
