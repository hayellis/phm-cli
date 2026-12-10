export interface TokenResponse {
  accessToken: string;
  refreshToken?: string | null;
}

export interface OtpSessionData {
  otpDeliveryChannel?: string | null;
  authorizationCode?: string | null;
  identityToken?: string | null;
}

export interface OtpSession {
  id: string;
  status?: string | null;
  type?: string | null;
  userId?: string | null;
  otpData?: OtpSessionData | null;
  authorizationCode?: string | null;
  identityToken?: string | null;
}

export interface UserOrganizationRef {
  id: number;
  name: string;
  type: string;
}
