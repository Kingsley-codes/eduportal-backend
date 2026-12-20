// middlewares/rateLimit.ts
import rateLimit from "express-rate-limit";

export const connectionLimiter = rateLimit({
  windowMs: 10 * 60 * 1000, // 10 minute
  max: 4, // 4 requests per 10 minutes per IP
  message: {
    success: false,
    message: "Too many test requests. Please try again in an hour.",
  },
});

const message = {
  status: "fail",
  message: "Too many attempts. Please try again later.",
};

export const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message,
});

export const registrationLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 8,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message,
});

export const applicationStatusLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 15,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message,
});

export const childLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: "draft-8",
  legacyHeaders: false,
  message,
});
