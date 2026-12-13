/**
 * Sign-in. Mojang must approve Ladope as a new third-party app before a Microsoft account can sign in
 * to Minecraft. Until that approval exists, the only provider is `notApprovedAuth`, which fails with
 * a named error. No token is made up and no login is bypassed.
 */

export const MICROSOFT_NOT_APPROVED = "MICROSOFT_APP_NOT_APPROVED";

export interface Session {
  username: string;
  uuid: string;
  accessToken: string;
  userType: "msa" | "legacy";
}

export class LoginNotApprovedError extends Error {
  readonly code = MICROSOFT_NOT_APPROVED;
  constructor() {
    super(
      "Microsoft login is not approved yet. Mojang has to approve Ladope as a new app before accounts can sign in to Minecraft.",
    );
    this.name = "LoginNotApprovedError";
  }
}

/** Where a real Microsoft → Xbox Live → Minecraft login plugs in once it is approved. */
export interface AuthProvider {
  login(): Promise<Session>;
}

export const notApprovedAuth: AuthProvider = {
  login: async (): Promise<Session> => {
    throw new LoginNotApprovedError();
  },
};
