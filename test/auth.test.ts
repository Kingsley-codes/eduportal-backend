import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import express, { type ErrorRequestHandler } from "express";
import cookieParser from "cookie-parser";
import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import { Types } from "mongoose";
import Admin from "../src/models/admin.model.js";
import Student from "../src/models/student.model.js";
import Teacher from "../src/models/teacher.model.js";
import Parent from "../src/models/parent.model.js";
import AuditLog from "../src/models/audit.log.model.js";
import {
  signAccessToken, signRefreshToken, verifyToken, type PrincipalType,
} from "../src/helpers/jwtHelper.js";
import {
  adminAuthenticate, studentAuthenticate, teacherAuthenticate,
  parentAuthenticate, requireRole,
} from "../src/middleware/authenticationMiddleware.js";
import { csrfProtection } from "../src/middleware/csrfProtection.js";
import authRouter from "../src/routes/auth.routes.js";

const id = new Types.ObjectId();
const password = "test-password-only";
const passwordHash = bcrypt.hashSync(password, 4);
const principals: PrincipalType[] = ["student", "teacher", "parent", "admin"];
const environment = {
  JWT_SECRET: "synthetic-test-secret-with-at-least-32-characters",
  JWT_EXPIRES_IN: "15m",
  JWT_REFRESH_EXPIRES_IN: "7d",
};
const previousEnvironment = Object.fromEntries(
  Object.keys(environment).map((key) => [key, process.env[key]]),
);

let account: {
  _id: Types.ObjectId;
  status: string;
  role: string;
  sessionVersion: number;
  password: string;
};
let exists = true;
let databaseError = false;
let baseUrl: string;
const app = express();
app.use(express.json(), cookieParser());
app.use("/api", csrfProtection);
app.use("/api/auth", authRouter);
for (const [principal, middleware] of [
  ["student", studentAuthenticate], ["teacher", teacherAuthenticate],
  ["parent", parentAuthenticate], ["admin", adminAuthenticate],
] as const) {
  app.get(`/api/test/${principal}`, middleware, (req, res) => {
    res.json({ id: req[principal]?.toString() });
  });
}
app.get("/api/test/role", adminAuthenticate, requireRole(["superadmin"]), (_req, res) => {
  res.json({ allowed: true });
});
app.get("/api/test/role-without-auth", requireRole(["superadmin"]), (_req, res) => {
  res.json({ allowed: true });
});
const errorHandler: ErrorRequestHandler = (_error, _req, res, _next) => {
  res.status(500).json({ status: "error" });
};
app.use(errorHandler);
const server = app.listen(0, "127.0.0.1");

before(async () => {
  Object.assign(process.env, environment);
  if (!server.listening) await new Promise<void>((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  for (const [key, value] of Object.entries(previousEnvironment)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

beforeEach(() => {
  exists = true;
  databaseError = false;
  account = { _id: id, status: "active", role: "superadmin", sessionVersion: 3, password: passwordHash };
  const query = () => ({
    select: async (projection: string) => {
      if (databaseError) throw new Error("Test database unavailable");
      if (!exists) return null;
      const { password: storedPassword, sessionVersion, ...publicData } = account;
      const data = {
        ...publicData,
        ...(projection.includes("+sessionVersion") ? { sessionVersion } : {}),
        ...(projection.includes("+password") ? { password: storedPassword } : {}),
      };
      return { ...data, toObject: () => ({ ...data }) };
    },
  });
  for (const model of [Admin, Student, Teacher, Parent]) {
    mock.method(model, "findById", query);
  }
  mock.method(Admin, "findOne", query);
  mock.method(AuditLog, "create", async () => ({}));
  mock.method(Admin, "updateOne", async (filter, update) => {
    if (databaseError) throw new Error("Test database unavailable");
    assert.equal(filter._id.toString(), id.toString());
    assert.deepEqual(update, { $inc: { sessionVersion: 1 } });
    account.sessionVersion += 1;
    return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
  });
});
afterEach(() => mock.restoreAll());

function access(principal: PrincipalType = "admin", sv = account.sessionVersion) {
  return `${principal}_token=${signAccessToken(id.toString(), principal, sv)}`;
}

function refresh(sv = account.sessionVersion) {
  return `refresh_token=${signRefreshToken(id.toString(), "admin", sv)}`;
}

async function request(path: string, cookie = "", body?: object) {
  return fetch(`${baseUrl}${path}`, {
    method: body ? "POST" : "GET",
    headers: { cookie, "content-type": "application/json", "x-csrf-token": "test-csrf" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function cookieValue(response: globalThis.Response, name: string) {
  const cookie = response.headers.getSetCookie().find((value) => value.startsWith(`${name}=`));
  assert.ok(cookie, `Missing ${name} cookie`);
  return decodeURIComponent(cookie.split(";")[0]!.slice(name.length + 1));
}

for (const principal of principals) {
  test(`${principal}: tokens carry the version and enforce category and token purpose`, () => {
    const accessToken = signAccessToken(id.toString(), principal, 3);
    const refreshToken = signRefreshToken(id.toString(), principal, 3);
    assert.equal(verifyToken(accessToken, principal).sv, 3);
    assert.equal(verifyToken(refreshToken, principal, true).sv, 3);
    assert.equal(verifyToken(accessToken, principal).aud, principal);
    assert.throws(() => verifyToken(refreshToken, principal));
    assert.throws(() => verifyToken(accessToken, principal, true));
    const other = principal === "admin" ? "student" : "admin";
    assert.throws(() => verifyToken(accessToken, other));
  });

  test(`${principal}: authentication attaches the ID and rejects revoked sessions`, async () => {
    const response = await request(`/api/test/${principal}`, access(principal));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { id: id.toString() });
    const revoked = await request(`/api/test/${principal}`, access(principal, 2));
    assert.equal(revoked.status, 401);
    assert.equal((await revoked.json()).code, "SESSION_INVALIDATED");
  });

  test(`${principal}: missing, malformed and wrong-category cookies are rejected`, async () => {
    const path = `/api/test/${principal}`;
    assert.equal((await request(path)).status, 401);
    assert.equal((await request(path, `${principal}_token=invalid`)).status, 401);
    const other = principal === "admin" ? "student" : "admin";
    const wrong = `${principal}_token=${signAccessToken(id.toString(), other, 3)}`;
    assert.equal((await request(path, wrong)).status, 401);
  });

  for (const status of ["pending", "suspended", "expelled", "unknown"]) {
    test(`${principal}: ${status} accounts cannot authenticate`, async () => {
      account.status = status;
      assert.equal((await request(`/api/test/${principal}`, access(principal))).status, 403);
    });
  }
}

test("JWT signing rejects invalid session versions", () => {
  for (const sv of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => signAccessToken(id.toString(), "admin", sv));
    assert.throws(() => signRefreshToken(id.toString(), "admin", sv));
  }
});

test("verification rejects missing/invalid versions, invalid IDs, missing expiry and expired tokens", () => {
  const valid = jwt.decode(signAccessToken(id.toString(), "admin", 3)) as jwt.JwtPayload;
  for (const changes of [
    { sv: undefined }, { sv: -1 }, { sv: 0.5 }, { sv: "3" },
    { sub: "not-an-object-id" }, { sub: [id.toString()] },
    { exp: undefined }, { exp: 1 },
  ]) {
    const payload = Object.fromEntries(
      Object.entries({ ...valid, ...changes }).filter(([, value]) => value !== undefined),
    );
    const token = jwt.sign(payload, environment.JWT_SECRET);
    assert.throws(() => verifyToken(token, "admin"));
  }
  assert.throws(() => verifyToken(
    jwt.sign(valid, "wrong-secret"), "admin",
  ));
});

test("deleted accounts are unauthorized; database failures reach the error handler", async () => {
  exists = false;
  const missing = await request("/api/test/admin", access());
  assert.equal(missing.status, 401);
  assert.equal((await missing.json()).code, "ACCOUNT_NOT_FOUND");
  databaseError = true;
  assert.equal((await request("/api/test/admin", access())).status, 500);
  assert.equal((await request("/api/auth/refresh", refresh(), {})).status, 500);
});

test("the role guard uses the authenticated admin's current database role", async () => {
  assert.equal((await request("/api/test/role", access())).status, 200);
  account.role = "finance";
  assert.equal((await request("/api/test/role", access())).status, 403);
  assert.equal((await request("/api/test/role-without-auth")).status, 401);
  assert.equal((await request("/api/test/role", access("student"))).status, 401);
});

test("login issues versioned cookies and refresh accepts them on its actual route", async () => {
  const login = await request("/api/auth/login", "", {
    email: "admin@example.test", password, rememberMe: true,
  });
  assert.equal(login.status, 200);
  assert.equal(verifyToken(cookieValue(login, "admin_token"), "admin").sv, 3);
  const refreshToken = cookieValue(login, "refresh_token");
  assert.equal(verifyToken(refreshToken, "admin", true).sv, 3);
  assert.ok(login.headers.getSetCookie().some((cookie) =>
    cookie.startsWith("refresh_token=") && cookie.includes("Path=/api/auth/refresh")));
  const renewed = await request("/api/auth/refresh", `refresh_token=${refreshToken}`, {});
  assert.equal(renewed.status, 200);
  assert.equal(verifyToken(cookieValue(renewed, "admin_token"), "admin").sv, 3);
  const data = (await renewed.json()).data.admin;
  assert.equal(data.password, undefined);
  assert.equal(data.sessionVersion, undefined);
});

test("login without rememberMe clears a previous refresh cookie", async () => {
  const response = await request("/api/auth/login", refresh(), {
    email: "admin@example.test", password,
  });
  assert.equal(response.status, 200);
  assert.equal(cookieValue(response, "refresh_token"), "");
});

for (const status of ["pending", "suspended", "expelled"]) {
  test(`${status} accounts cannot log in or refresh`, async () => {
    account.status = status;
    assert.equal((await request("/api/auth/login", "", {
      email: "admin@example.test", password,
    })).status, 403);
    assert.equal((await request("/api/auth/refresh", refresh(), {})).status, 403);
  });
}

test("refresh rejects revoked, missing, invalid and access tokens", async () => {
  const revoked = await request("/api/auth/refresh", refresh(2), {});
  assert.equal(revoked.status, 401);
  assert.equal((await revoked.json()).code, "SESSION_INVALIDATED");
  assert.equal(cookieValue(revoked, "refresh_token"), "");
  for (const cookie of ["", "refresh_token=invalid", `refresh_token=${signAccessToken(id.toString(), "admin", 3)}`]) {
    assert.equal((await request("/api/auth/refresh", cookie, {})).status, 401);
  }
});

test("logout increments the stored version and revokes existing access and refresh tokens", async () => {
  const oldAccess = access();
  const oldRefresh = refresh();
  const noCsrf = await request("/api/auth/logout", oldAccess, {});
  assert.equal(noCsrf.status, 403);
  assert.equal(account.sessionVersion, 3);
  const logout = await request("/api/auth/logout", `${oldAccess}; csrf_token=test-csrf`, {});
  assert.equal(logout.status, 200);
  assert.equal(account.sessionVersion, 4);
  for (const cookie of ["admin_token", "refresh_token", "csrf_token"]) {
    assert.equal(cookieValue(logout, cookie), "");
  }
  assert.equal((await request("/api/test/admin", oldAccess)).status, 401);
  assert.equal((await request("/api/auth/refresh", oldRefresh, {})).status, 401);
  assert.equal((await request("/api/test/admin", access())).status, 200);
});

test("model defaults preserve existing accounts at version zero and reject invalid versions", async () => {
  for (const Model of [Admin, Student, Teacher, Parent]) {
    const document = new Model();
    assert.equal(document.sessionVersion, 0);
    assert.equal(Model.hydrate({ _id: id }).sessionVersion, 0);
    assert.equal(Model.schema.path("sessionVersion").options.select, false);
    await document.validate(["sessionVersion"]);
    for (const sv of [-1, 0.5]) {
      document.sessionVersion = sv;
      await assert.rejects(document.validate(["sessionVersion"]), { name: "ValidationError" });
    }
  }
});
