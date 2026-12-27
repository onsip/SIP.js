import { Invitation, Inviter, Referral, UserAgent } from "../../../../lib/api/index.js";
import { SessionManager, SessionManagerDelegate } from "../../../../lib/platform/web/index.js";
import { makeMockSessionDescriptionHandlerFactory } from "../../../support/api/session-description-handler-mock.js";
import { TransportFake } from "../../../support/api/transport-fake.js";

describe("Web SessionManager", () => {
  const target = "sip:bob@example.com";
  let delegate: jasmine.SpyObj<Required<Pick<SessionManagerDelegate, "onCallReceived">>>;

  async function makeSessionManager(maxSimultaneousSessions: number): Promise<SessionManager> {
    const sessionManager = new SessionManager("wss://example.com", {
      delegate,
      maxSimultaneousSessions,
      userAgentOptions: {
        logBuiltinEnabled: false,
        sessionDescriptionHandlerFactory: makeMockSessionDescriptionHandlerFactory("alice", 0, []),
        transportConstructor: TransportFake,
        uri: UserAgent.makeURI("sip:alice@example.com")
      }
    });
    await sessionManager.connect();
    return sessionManager;
  }

  function makeInvitation(): jasmine.SpyObj<Invitation> {
    const invitation = jasmine.createSpyObj<Invitation>("Invitation", ["reject"], {
      id: "incoming",
      stateChange: jasmine.createSpyObj("Emitter", ["addListener"])
    });
    invitation.reject.and.resolveTo();
    return invitation;
  }

  function makeReferral(sessionManager: SessionManager): jasmine.SpyObj<Referral> {
    const referral = jasmine.createSpyObj<Referral>("Referral", ["accept", "reject", "makeInviter"]);
    referral.accept.and.resolveTo();
    referral.reject.and.resolveTo();
    referral.makeInviter.and.callFake((options) => {
      const uri = UserAgent.makeURI("sip:carol@example.com");
      if (!uri) {
        throw new Error("URI undefined.");
      }
      return new Inviter(sessionManager.userAgent, uri, options);
    });
    return referral;
  }

  beforeEach(() => {
    delegate = jasmine.createSpyObj("SessionManagerDelegate", ["onCallReceived"]);
  });

  describe("maxSimultaneousSessions", () => {
    it("rejects an outgoing call when the maximum is reached", async () => {
      const sessionManager = await makeSessionManager(1);
      await sessionManager.call(target);
      await expectAsync(sessionManager.call(target)).toBeRejectedWithError(
        "Maximum number of sessions already exists."
      );
      expect(sessionManager.managedSessions.length).toBe(1);
    });

    it("rejects an incoming call when the maximum is reached", async () => {
      const sessionManager = await makeSessionManager(1);
      await sessionManager.call(target);
      const invitation = makeInvitation();
      sessionManager.userAgent.delegate?.onInvite?.(invitation);
      expect(invitation.reject).toHaveBeenCalledTimes(1);
      expect(delegate.onCallReceived).not.toHaveBeenCalled();
      expect(sessionManager.managedSessions.length).toBe(1);
    });

    it("accepts an incoming call below the maximum", async () => {
      const sessionManager = await makeSessionManager(2);
      await sessionManager.call(target);
      const invitation = makeInvitation();
      sessionManager.userAgent.delegate?.onInvite?.(invitation);
      expect(invitation.reject).not.toHaveBeenCalled();
      expect(delegate.onCallReceived).toHaveBeenCalledTimes(1);
      expect(sessionManager.managedSessions.length).toBe(2);
    });

    it("allows any number of calls when set to 0", async () => {
      const sessionManager = await makeSessionManager(0);
      await sessionManager.call(target);
      await sessionManager.call(target);
      await sessionManager.call(target);
      expect(sessionManager.managedSessions.length).toBe(3);
    });

    it("rejects a REFER when the other sessions reach the maximum", async () => {
      const sessionManager = await makeSessionManager(1);
      const inviter = await sessionManager.call(target);
      sessionManager.managedSessions.push({ ...sessionManager.managedSessions[0], session: makeInvitation() });
      const referral = makeReferral(sessionManager);
      inviter.delegate?.onRefer?.(referral);
      await Promise.resolve();
      expect(referral.reject).toHaveBeenCalledTimes(1);
      expect(referral.accept).not.toHaveBeenCalled();
      expect(referral.makeInviter).not.toHaveBeenCalled();
    });

    it("follows a REFER received by the only session", async () => {
      const sessionManager = await makeSessionManager(1);
      const inviter = await sessionManager.call(target);
      const referral = makeReferral(sessionManager);
      inviter.delegate?.onRefer?.(referral);
      await Promise.resolve();
      expect(referral.reject).not.toHaveBeenCalled();
      expect(referral.accept).toHaveBeenCalledTimes(1);
      expect(referral.makeInviter).toHaveBeenCalledTimes(1);
    });
  });
});
