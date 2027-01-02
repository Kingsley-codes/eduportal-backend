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
import { loginLimiter } from "../src/middleware/rateLimit.js";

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
let accounts: Record<PrincipalType, typeof account>;
const models = { admin: Admin, student: Student, teacher: Teacher, parent: Parent };
let loginEvents: Record<string, unknown>[];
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
  loginLimiter.resetKey("127.0.0.1");
  exists = true;
  databaseError = false;
  account = { _id: id, status: "active", role: "superadmin", sessionVersion: 3, password: passwordHash };
  accounts = { admin: account, student: { ...account }, teacher: { ...account }, parent: { ...account } };
  const query = (principal: PrincipalType) => () => ({
    select: async (projection: string) => {
      if (databaseError) throw new Error("Test database unavailable");
      if (!exists) return null;
      const { password: storedPassword, sessionVersion, role, ...publicData } = accounts[principal];
      const data = {
        ...publicData,
        ...(principal === "admin" ? { role } : {}),
        ...(projection.includes("+sessionVersion") ? { sessionVersion } : {}),
        ...(projection.includes("+password") ? { password: storedPassword } : {}),
      };
      return { ...data, toObject: () => ({ ...data }) };
    },
  });
  for (const principal of principals) {
    const model = models[principal];
    mock.method(model, "findById", query(principal));
    mock.method(model, "findOne", query(principal));
    mock.method(model, "updateOne", async (filter, update) => {
      if (databaseError) throw new Error("Test database unavailable");
      assert.equal(filter._id.toString(), id.toString());
      assert.deepEqual(update, { $inc: { sessionVersion: 1 } });
      accounts[principal].sessionVersion += 1;
      return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
    });
  }
  loginEvents = [];
  mock.method(AuditLog, "create", async (event: Record<string, unknown>) => { loginEvents.push(event); return {}; });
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
      accounts[principal].status = status;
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
  assert.equal((await request("/api/auth/admin/refresh", refresh(), {})).status, 500);
});

test("the role guard uses the authenticated admin's current database role", async () => {
  assert.equal((await request("/api/test/role", access())).status, 200);
  account.role = "finance";
  assert.equal((await request("/api/test/role", access())).status, 403);
  assert.equal((await request("/api/test/role-without-auth")).status, 401);
  assert.equal((await request("/api/test/role", access("student"))).status, 401);
});

test("login issues versioned cookies and refresh accepts them on its actual route", async () => {
  const login = await request("/api/auth/admin/login", "", {
    email: "admin@example.test", password, rememberMe: true,
  });
  assert.equal(login.status, 200);
  assert.equal(loginEvents.length, 1);
  assert.equal(loginEvents[0]?.action, "admin login");
  assert.equal(String(loginEvents[0]?.admin), String(id));
  assert.equal(String(loginEvents[0]?.targetId), String(id));
  assert.equal(verifyToken(cookieValue(login, "admin_token"), "admin").sv, 3);
  const refreshToken = cookieValue(login, "refresh_token");
  assert.equal(verifyToken(refreshToken, "admin", true).sv, 3);
  assert.ok(login.headers.getSetCookie().some((cookie) =>
    cookie.startsWith("refresh_token=") && cookie.includes("Path=/api/auth/admin/refresh")));
  const renewed = await request("/api/auth/admin/refresh", `refresh_token=${refreshToken}`, {});
  assert.equal(renewed.status, 200);
  assert.equal(verifyToken(cookieValue(renewed, "admin_token"), "admin").sv, 3);
  const data = (await renewed.json()).data.admin;
  assert.equal(data.password, undefined);
  assert.equal(data.sessionVersion, undefined);
});

test("login without rememberMe clears a previous refresh cookie", async () => {
  const response = await request("/api/auth/admin/login", refresh(), {
    email: "admin@example.test", password,
  });
  assert.equal(response.status, 200);
  assert.equal(cookieValue(response, "refresh_token"), "");
});

for (const status of ["pending", "suspended", "expelled"]) {
  test(`${status} accounts cannot log in or refresh`, async () => {
    account.status = status;
    assert.equal((await request("/api/auth/admin/login", "", {
      email: "admin@example.test", password,
    })).status, 403);
    assert.equal((await request("/api/auth/admin/refresh", refresh(), {})).status, 403);
  });
}

test("refresh rejects revoked, missing, invalid and access tokens", async () => {
  const revoked = await request("/api/auth/admin/refresh", refresh(2), {});
  assert.equal(revoked.status, 401);
  assert.equal((await revoked.json()).code, "SESSION_INVALIDATED");
  assert.equal(cookieValue(revoked, "refresh_token"), "");
  for (const cookie of ["", "refresh_token=invalid", `refresh_token=${signAccessToken(id.toString(), "admin", 3)}`]) {
    assert.equal((await request("/api/auth/admin/refresh", cookie, {})).status, 401);
  }
});

test("logout increments the stored version and revokes existing access and refresh tokens", async () => {
  const oldAccess = access();
  const oldRefresh = refresh();
  const noCsrf = await request("/api/auth/admin/logout", oldAccess, {});
  assert.equal(noCsrf.status, 403);
  assert.equal(account.sessionVersion, 3);
  const logout = await request("/api/auth/admin/logout", `${oldAccess}; csrf_token=test-csrf`, {});
  assert.equal(logout.status, 200);
  assert.equal(account.sessionVersion, 4);
  for (const cookie of ["admin_token", "refresh_token", "csrf_token"]) {
    assert.equal(cookieValue(logout, cookie), "");
  }
  assert.equal((await request("/api/test/admin", oldAccess)).status, 401);
  assert.equal((await request("/api/auth/admin/refresh", oldRefresh, {})).status, 401);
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

for (const principal of principals) {
  test(`${principal}: login, me, refresh and logout form a complete isolated session lifecycle`, async () => {
    const base = `/api/auth/${principal}`;
    const login = await request(`${base}/login`, "", {
      email: `${principal}@example.test`, password, rememberMe: true,
    });
    assert.equal(login.status, 200);
    const token = cookieValue(login, `${principal}_token`);
    const refreshToken = cookieValue(login, "refresh_token");
    assert.equal(verifyToken(token, principal).sv, 3);
    assert.equal(verifyToken(refreshToken, principal, true).sv, 3);
    assert.ok(login.headers.getSetCookie().some((cookie) =>
      cookie.startsWith("refresh_token=") && cookie.includes(`Path=${base}/refresh`)));
    const accessCookie = `${principal}_token=${token}`;

    const me = await request(`${base}/me`, accessCookie);
    assert.equal(me.status, 200);
    const meData = (await me.json()).data;
    assert.equal(meData._id, id.toString());
    assert.equal(meData.password, undefined);
    assert.equal(meData.sessionVersion, undefined);

    const renewed = await request(`${base}/refresh`, `refresh_token=${refreshToken}`, {});
    assert.equal(renewed.status, 200);
    assert.equal(verifyToken(cookieValue(renewed, `${principal}_token`), principal).sv, 3);
    const refreshedData = (await renewed.json()).data[principal];
    assert.equal(refreshedData.password, undefined);
    assert.equal(refreshedData.sessionVersion, undefined);

    const noCsrf = await request(`${base}/logout`, accessCookie, {});
    assert.equal(noCsrf.status, 403);
    const logout = await request(`${base}/logout`, `${accessCookie}; csrf_token=test-csrf`, {});
    assert.equal(logout.status, 200);
    assert.equal(cookieValue(logout, `${principal}_token`), "");
    assert.equal(cookieValue(logout, "refresh_token"), "");
    assert.ok(logout.headers.getSetCookie().some((cookie) =>
      cookie.startsWith("refresh_token=") && cookie.includes(`Path=${base}/refresh`)));
    assert.equal(accounts[principal].sessionVersion, 4);
    for (const other of principals.filter((value) => value !== principal)) {
      assert.equal(accounts[other].sessionVersion, 3);
    }
    assert.equal((await request(`${base}/me`, accessCookie)).status, 401);
    assert.equal((await request(`${base}/refresh`, `refresh_token=${refreshToken}`, {})).status, 401);
  });

  test(`${principal}: protected endpoints reject missing and wrong-category sessions`, async () => {
    const base = `/api/auth/${principal}`;
    const other = principal === "admin" ? "student" : "admin";
    const wrongAccess = `${principal}_token=${signAccessToken(id.toString(), other, 3)}`;
    const wrongRefresh = `refresh_token=${signRefreshToken(id.toString(), other, 3)}`;
    assert.equal((await request(`${base}/me`)).status, 401);
    assert.equal((await request(`${base}/me`, wrongAccess)).status, 401);
    assert.equal((await request(`${base}/logout`, "csrf_token=test-csrf", {})).status, 401);
    assert.equal((await request(`${base}/refresh`, wrongRefresh, {})).status, 401);
    assert.equal((await request(`${base}/refresh`, "", {})).status, 401);
  });

  test(`${principal}: login uses only its category and validates credentials and input`, async () => {
    const path = `/api/auth/${principal}/login`;
    const invalidPassword = await request(path, "", { email: "test@example.test", password: "wrong-password" });
    assert.equal(invalidPassword.status, 401);
    assert.equal(invalidPassword.headers.getSetCookie().length, 0);
    for (const body of [
      {}, { email: { $ne: null }, password },
      { email: "test@example.test", password: 123 },
      { email: "test@example.test", password, rememberMe: "false" },
    ]) {
      assert.equal((await request(path, "", body)).status, 400);
    }
    mock.method(models[principal], "findOne", () => ({ select: async () => null }));
    const missingAccount = await request(path, "", { email: "test@example.test", password });
    assert.equal(missingAccount.status, 401);
    assert.equal(missingAccount.headers.getSetCookie().length, 0);
  });

  test(`${principal}: non-remembered login clears only its refresh-cookie path`, async () => {
    const response = await request(`/api/auth/${principal}/login`, "", {
      email: "test@example.test", password, rememberMe: false,
    });
    assert.equal(response.status, 200);
    assert.equal(cookieValue(response, "refresh_token"), "");
    assert.ok(response.headers.getSetCookie().some((cookie) =>
      cookie.startsWith("refresh_token=") && cookie.includes(`Path=/api/auth/${principal}/refresh`)));
  });

  for (const status of ["pending", "suspended", "expelled"]) {
    test(`${principal}: ${status} status blocks login, me and refresh`, async () => {
      accounts[principal].status = status;
      const base = `/api/auth/${principal}`;
      const login = await request(`${base}/login`, "", { email: "test@example.test", password });
      assert.equal(login.status, 403);
      assert.equal(login.headers.getSetCookie().length, 0);
      assert.equal((await request(`${base}/me`, access(principal))).status, 403);
      const token = signRefreshToken(id.toString(), principal, 3);
      assert.equal((await request(`${base}/refresh`, `refresh_token=${token}`, {})).status, 403);
    });
  }
}
