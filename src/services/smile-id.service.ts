import crypto from "node:crypto";

// ─── Types ───────────────────────────────────────────────────

interface SmileIdResponse {
  JSONVersion: string;
  SmileJobID: string;
  PartnerParams: {
    job_id: string;
    user_id: string;
    job_type: number;
  };
  ResultType: string;
  ResultText: string;
  ResultCode: string;
  Actions: {
    Verify_ID_Number: string;
    Return_Personal_Info: string;
  };
  FullData?: {
    DOB?: string;
    FullName?: string;
    ExpirationDate?: string;
    NIN?: string;
    Photo?: string;
  };
}

interface JobStatusResponse {
  job_success: boolean;
  result: SmileIdResponse;
}

// ─── Simulated KYC (Smile ID not yet configured) ────────────
// TODO: Replace with real Smile ID API calls once account is set up.
// For now, all Ghana Card submissions return a simulated success.

export async function submitEnhancedKyc(params: {
  userId: string;
  ghanaCardNumber: string;
  firstName: string;
  lastName: string;
  dob: string;
}): Promise<SmileIdResponse> {
  const jobId = crypto.randomUUID();

  // Simulate a successful verification
  return {
    JSONVersion: "1.0.0",
    SmileJobID: `sim_${jobId}`,
    PartnerParams: {
      job_id: jobId,
      user_id: params.userId,
      job_type: 5,
    },
    ResultType: "ID Verification",
    ResultText: "ID Number Validated (simulated)",
    ResultCode: "1012",
    Actions: {
      Verify_ID_Number: "Verified",
      Return_Personal_Info: "Returned",
    },
    FullData: {
      FullName: `${params.firstName} ${params.lastName}`,
      DOB: params.dob,
    },
  };
}

export async function getJobStatus(
  jobId: string,
  userId: string,
): Promise<JobStatusResponse> {
  // Simulate a successful job status check
  return {
    job_success: true,
    result: {
      JSONVersion: "1.0.0",
      SmileJobID: `sim_${jobId}`,
      PartnerParams: {
        job_id: jobId,
        user_id: userId,
        job_type: 5,
      },
      ResultType: "ID Verification",
      ResultText: "ID Number Validated (simulated)",
      ResultCode: "1012",
      Actions: {
        Verify_ID_Number: "Verified",
        Return_Personal_Info: "Returned",
      },
    },
  };
}
