import { describe, expect, it } from "vitest";
import { canSignUp, inviteCode, joinWords, pageAfterSignIn, pageAfterSignUp, passkeyProblem, phoneAsking, phoneReturn, signInPath } from "../../src/auth/rules";

const named = (name: string, message = "browser words") => Object.assign(new Error(message), { name });

describe("the gate", () => {
  it("sends someone who isn't signed in to Sign in, and back to the page they wanted", () => {
    // Arrange
    const here = { pathname: "/pots/3", search: "?month=2026-11" };
    // Act
    const path = signInPath(here);
    const back = pageAfterSignIn(path.slice("/sign-in".length));
    // Assert
    expect(path).toBe("/sign-in?next=%2Fpots%2F3%3Fmonth%3D2026-11");
    expect(back).toBe("/pots/3?month=2026-11");
  });

  it("keeps the address short for the home page", () => {
    expect(signInPath({ pathname: "/pots", search: "" })).toBe("/sign-in");
  });

  it("never sends someone to another website after signing in", () => {
    for (const next of ["https://evil.example", "//evil.example", "/\\evil.example", "javascript:alert(1)"]) {
      expect(pageAfterSignIn(`?next=${encodeURIComponent(next)}`)).toBe("/pots");
    }
  });
});

describe("Sign Up", () => {
  it("reads the code from after the #", () => {
    expect(inviteCode("#abc_DEF-123")).toBe("abc_DEF-123");
  });

  it("waits for a name before Create account works", () => {
    // Arrange
    const words = joinWords({ kind: "account", invited_by: "Alex", name: null });
    // Act and assert
    expect(words.button).toBe("Create account");
    expect([canSignUp(words, ""), canSignUp(words, "   "), canSignUp(words, "Sam")]).toEqual([false, false, true]);
  });

  it("asks for no name when the link is for a new passkey", () => {
    // Arrange
    const words = joinWords({ kind: "passkey", invited_by: "Alex", name: "Sam" });
    // Assert
    expect(words.intro).toBe("Add a passkey for Sam.");
    expect(canSignUp(words, "")).toBe(true);
  });

  it("says whose pots you're joining", () => {
    expect(joinWords({ kind: "join", invited_by: "Alex", name: null }).intro).toBe("Alex invited you to share their pots.");
  });

  it("opens Getting started for a new account and the pots for everyone else", () => {
    expect([pageAfterSignUp("account"), pageAfterSignUp("owner"), pageAfterSignUp("join"), pageAfterSignUp("passkey")]).toEqual(["/welcome", "/welcome", "/pots", "/pots"]);
  });

  it("says plainly that no passkey was made when someone cancels", () => {
    expect(passkeyProblem(named("NotAllowedError"), "making")).toBe("No passkey was made. Try again.");
    expect(passkeyProblem(named("NotAllowedError"), "using")).toBe("You weren't signed in. Try again.");
  });

  it("passes on what the server said", () => {
    expect(passkeyProblem(new Error("That passkey didn't work. Try again."), "using")).toBe("That passkey didn't work. Try again.");
  });
});

describe("signing in on the phone app", () => {
  const challenge = "a".repeat(43);

  it("reads what the app asked for, and gives a nameless phone a name", () => {
    expect(phoneAsking(`?challenge=${challenge}&name=Sam%27s%20Pixel`)).toEqual({ challenge, name: "Sam's Pixel" });
    expect(phoneAsking(`?challenge=${challenge}`)?.name).toBe("Your phone");
  });

  it("asks nothing when the page wasn't opened by the app", () => {
    expect(phoneAsking("")).toBeNull();
    expect(phoneAsking("?challenge=too-short")).toBeNull();
  });

  it("only ever goes back to the app itself", () => {
    expect(phoneReturn("a/b?c")).toBe("pots://signed-in?code=a%2Fb%3Fc");
  });
});
