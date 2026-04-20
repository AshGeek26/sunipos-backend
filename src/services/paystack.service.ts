import { env } from "../config/env.js";
import { Errors } from "../utils/errors.js";

const PAYSTACK_BASE = "https://api.paystack.co";

interface PaystackResponse<T> {
  status: boolean;
  message: string;
  data: T;
}

interface ResolvedAccount {
  account_number: string;
  account_name: string;
  bank_id: number;
}

interface Subaccount {
  id: number;
  subaccount_code: string;
  business_name: string;
  settlement_bank: string;
  account_number: string;
  percentage_charge: number;
}

export interface PaystackTransactionData {
  id: number;
  reference: string;
  amount: number;
  currency: string;
  channel: string;
  status: string;
  fees: number;
  paid_at: string;
  gateway_response?: string;
  message?: string;
  authorization: {
    channel: string;
  };
  customer: {
    email: string;
    phone: string;
  };
  subaccount: {
    subaccount_code: string;
  };
  display_text?: string;
}

export interface PaystackChargeStatusData {
  reference: string;
  status: string;
  display_text?: string;
  gateway_response?: string;
  message?: string;
}

interface ChargeResponse {
  reference: string;
  status: string;
  display_text?: string;
}

interface SubmitOtpResponse {
  reference: string;
  status: string;
  display_text?: string;
}

async function paystackFetch<T>(
  path: string,
  options: RequestInit = {},
): Promise<PaystackResponse<T>> {
  const res = await fetch(`${PAYSTACK_BASE}${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${env.PAYSTACK_SECRET_KEY}`,
      "Content-Type": "application/json",
      ...options.headers,
    },
  });

  const json = (await res.json()) as PaystackResponse<T>;

  if (!res.ok || !json.status) {
    throw Errors.externalService("Paystack", json.message, json);
  }

  return json;
}

const isTestMode = env.PAYSTACK_SECRET_KEY.startsWith("sk_test_");

export async function resolveAccount(
  accountNumber: string,
  bankCode: string,
): Promise<ResolvedAccount> {
  // In test mode, Paystack limits real resolves to 3/day.
  // Use test bank code "001" to always get a response, then
  // try the real code if it fails.
  if (isTestMode) {
    try {
      const params = new URLSearchParams({
        account_number: accountNumber,
        bank_code: bankCode,
      });
      const res = await paystackFetch<ResolvedAccount>(
        `/bank/resolve?${params.toString()}`,
      );
      return res.data;
    } catch {
      // Daily limit hit — fall back to test bank code
      const params = new URLSearchParams({
        account_number: accountNumber,
        bank_code: "001",
      });
      const res = await paystackFetch<ResolvedAccount>(
        `/bank/resolve?${params.toString()}`,
      );
      return res.data;
    }
  }

  const params = new URLSearchParams({
    account_number: accountNumber,
    bank_code: bankCode,
  });

  const res = await paystackFetch<ResolvedAccount>(
    `/bank/resolve?${params.toString()}`,
  );
  return res.data;
}

export async function createSubaccount(params: {
  business_name: string;
  settlement_bank: string;
  account_number: string;
  percentage_charge: number;
}): Promise<Subaccount> {
  const res = await paystackFetch<Subaccount>("/subaccount", {
    method: "POST",
    body: JSON.stringify({
      ...params,
      percentage_charge: params.percentage_charge,
      primary_contact_email: undefined,
    }),
  });
  return res.data;
}

export async function updatePaystackSubaccount(
  code: string,
  updates: {
    settlement_bank?: string;
    account_number?: string;
    business_name?: string;
  },
): Promise<Subaccount> {
  const res = await paystackFetch<Subaccount>(`/subaccount/${code}`, {
    method: "PUT",
    body: JSON.stringify(updates),
  });
  return res.data;
}

export async function chargeMobileMoney(params: {
  email: string;
  amount: number; // in pesewas
  currency: string;
  reference: string;
  mobile_money: {
    phone: string;
    provider: string;
  };
  subaccount: string;
}): Promise<ChargeResponse> {
  const res = await paystackFetch<ChargeResponse>("/charge", {
    method: "POST",
    body: JSON.stringify({
      ...params,
      bearer: "subaccount",
    }),
  });
  return res.data;
}

export async function submitChargeOtp(params: {
  reference: string;
  otp: string;
}): Promise<SubmitOtpResponse> {
  const res = await paystackFetch<SubmitOtpResponse>("/charge/submit_otp", {
    method: "POST",
    body: JSON.stringify(params),
  });
  return res.data;
}

export async function verifyTransaction(
  reference: string,
): Promise<PaystackTransactionData> {
  const res = await paystackFetch<PaystackTransactionData>(
    `/transaction/verify/${encodeURIComponent(reference)}`,
  );
  return res.data;
}

export async function checkPendingCharge(
  reference: string,
): Promise<PaystackChargeStatusData> {
  const res = await paystackFetch<PaystackChargeStatusData>(
    `/charge/${encodeURIComponent(reference)}`,
  );
  return res.data;
}

export function isTerminalChargeStatus(status: string | null | undefined) {
  if (!status) return false;
  return status === "failed" || status === "abandoned" || status === "timeout";
}
