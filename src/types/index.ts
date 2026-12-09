import { Types } from "mongoose";

export interface LoginRequestBody {
  email: string;
  password: string;
  rememberMe?: boolean;
}

export interface RegisterRequestBody {
  firstName: string;
  lastName: string;
  email: string;
  sponsored?: boolean;
  password: string;
  confirmPassword: string;
  role: "CopyTrader" | "ProTrader";
}

// ─── API Responses ────────────────────────────────────────────────────────────

export interface ApiResponse<T = undefined> {
  success: boolean;
  message?: string;
  data?: T;
}
