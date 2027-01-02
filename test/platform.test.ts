import { AccountNotification } from "../src/models/account-notification.model.js";
import { AttendanceRegister } from "../src/models/teaching.model.js";
import { MediaCleanup } from "../src/models/platform.model.js";
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import type { AddressInfo } from "node:net";
import { crc32 } from "node:zlib";
import mongoose from "mongoose";
import bcrypt from "bcrypt";
import { MongoMemoryReplSet } from "mongodb-memory-server";
import app from "../src/app.js";
import Admin from "../src/models/admin.model.js";
import Teacher from "../src/models/teacher.model.js";
import AuditLog, { backfillAuditReferences } from "../src/models/audit.log.model.js";
import { AcademicSession, ClassArm, ClassLevel, Enrollment, Subject, TeacherAssignment } from "../src/models/academics.model.js";
import { FeeAssessment, FeeStructure } from "../src/models/fees.model.js";
import Parent from "../src/models/parent.model.js";
import Student from "../src/models/student.model.js";
import { schoolDate } from "../src/services/academics.service.js";
import {
  AccountToken,
  EmailJob,
  School,
  StatusHistory,
} from "../src/models/platform.model.js";
import {
  decrypt,
  encrypt,
  hashToken,
  password,
} from "../src/helpers/platform.js";
import { signAccessToken } from "../src/helpers/jwtHelper.js";
import { deliverNextEmail } from "../src/services/email.service.js";
import { loginLimiter } from "../src/middleware/rateLimit.js";
import {
  imageSignature,
  cleanupNextPhoto,
} from "../src/services/media.service.js";

let replica: MongoMemoryReplSet;
const server = app.listen(0, "127.0.0.1");
let base = "";
let adminId: mongoose.Types.ObjectId;
const pass = "synthetic-test-password";
let adminCookie = "";
before(
  async () => {
    Object.assign(process.env, {
      JWT_SECRET: "synthetic-integration-key-at-least-32-chars",
      JWT_EXPIRES_IN: "15m",
      JWT_REFRESH_EXPIRES_IN: "7d",
      EMAIL_ENCRYPTION_KEY: "ab".repeat(32),
      FRONTEND_URL: "http://localhost:3000",
      GMAIL_CLIENT_ID: "test-client",
      GMAIL_CLIENT_SECRET: "test-secret",
      GMAIL_REFRESH_TOKEN: "test-refresh",
      GMAIL_SENDER: "school@example.test",
    });
    replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    await mongoose.connect(replica.getUri("eduportal_test"));
    await Promise.all(
      Object.values(mongoose.models).map((model) => model.init()),
    );
    if (!server.listening)
      await new Promise<void>((resolve) => server.once("listening", resolve));
    base = "http://127.0.0.1:" + (server.address() as AddressInfo).port;
  },
  { timeout: 900000 },
);
beforeEach(async () => {
  loginLimiter.resetKey("127.0.0.1");
  await Promise.all(
    Object.values(mongoose.models).map((model) => model.collection.deleteMany({})),
  );
  await School.create({
    _id: "school",
    name: "Synthetic School",
    contactEmail: "school@example.test",
  });
  const admin = await Admin.create({
    firstName: "Test",
    lastName: "Owner",
    email: "owner@example.test",
    password: await bcrypt.hash(pass, 4),
    role: "superadmin",
    status: "active",
  });
  adminId = admin._id;
  adminCookie =
    "admin_token=" +
    signAccessToken(adminId.toString(), "admin", 0) +
    "; csrf_token=test-csrf";
});
after(async () => {
  mock.restoreAll();
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await mongoose.disconnect();
  if (replica) await replica.stop();
});
async function request(
  path: string,
  method = "GET",
  body?: object,
  cookie = adminCookie,
  headers: Record<string, string> = {},
) {
  return fetch(base + path, {
    method,
    headers: {
      "content-type": "application/json",
      "x-csrf-token": "test-csrf",
      cookie,
      ...headers,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function scoreDocument(parts: Record<string, string>) {
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const file = Buffer.from(name);
    const data = Buffer.from(text);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50);
    header.writeUInt16LE(20, 4);
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(file.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50);
    entry.writeUInt16LE(20, 4);
    header.copy(entry, 6, 4, 30);
    entry.writeUInt32LE(offset, 42);
    local.push(header, file, data);
    central.push(entry, file);
    offset += header.length + file.length + data.length;
  }
  const footer = Buffer.alloc(22);
  footer.writeUInt32LE(0x06054b50);
  footer.writeUInt16LE(central.length / 2, 8);
  footer.writeUInt16LE(central.length / 2, 10);
  footer.writeUInt32LE(central.reduce((total, chunk) => total + chunk.length, 0), 12);
  footer.writeUInt32LE(offset, 16);
  return new Blob([new Uint8Array(Buffer.concat([...local, ...central, footer]))]);
}
async function invite(category = "admin") {
  const response = await request("/api/v1/staff", "POST", {
    category,
    firstName: "New",
    lastName: "Colleague",
    email: "colleague@example.test",
    ...(category === "admin" ? { role: "records" } : {}),
  });
  assert.equal(
    response.status,
    201,
    JSON.stringify(await response.clone().json()),
  );
  const job = await EmailJob.findOne({}).select("+encryptedBody");
  assert.ok(job);
  const token = decrypt(job.encryptedBody).match(/setup#([a-f0-9]{64})/)?.[1];
  assert.ok(token);
  return { token, job, id: (await response.json()).data.id };
}
test("health, readiness, public allowlist and standard errors", async () => {
  assert.equal((await request("/api/v1/health")).status, 200);
  assert.equal((await request("/api/v1/ready")).status, 200);
  const school = (await (await request("/api/v1/school")).json()).data;
  assert.deepEqual(Object.keys(school).sort(), [
    "contactEmail",
    "motto",
    "name",
    "provisioned",
  ]);
  assert.equal((await request("/api/v1/nope")).status, 404);
  const malformed = await fetch(base + "/api/v1/account/complete", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{",
  });
  assert.equal(malformed.status, 400);
});
test("staff invitation, setup, single use and audit are transactional", async () => {
  const { token, id } = await invite();
  assert.equal((await AccountToken.findOne({}))!.hash, hashToken(token));
  const setup = await request(
    "/api/v1/account/complete",
    "POST",
    { password: pass },
    "",
    { "x-account-token": token },
  );
  assert.equal(setup.status, 200);
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass },
        "",
        { "x-account-token": token },
      )
    ).status,
    400,
  );
  const person = await Admin.findById(id).select("+password +sessionVersion");
  assert.equal(person!.status, "active");
  assert.equal(person!.sessionVersion, 1);
  assert.ok(await bcrypt.compare(pass, person!.password!));
  const detail = (await (await request("/api/v1/staff/admin/" + id)).json())
    .data;
  assert.equal(detail.account.password, undefined);
  assert.equal(detail.account.sessionVersion, undefined);
  assert.equal(await AuditLog.countDocuments({ targetId: id }), 2);
  assert.equal(await StatusHistory.countDocuments({ accountId: id }), 2);
});
test("audit IDs use the short staff ID format and backfill preserves matching IDs", async () => {
  const shortAuditId = /^AUD-[A-Z0-9]{10}$/;
  const current = await AuditLog.create({ action: "new audit event" });
  assert.match(current.customId, shortAuditId);
  assert.equal((await AuditLog.findById(current._id))?.customId, current.customId);

  const oldId = new mongoose.Types.ObjectId();
  const oldReference = `AUD-${BigInt(`0x${oldId.toHexString()}`).toString(36).toUpperCase()}`;
  const missingId = new mongoose.Types.ObjectId();
  const longId = new mongoose.Types.ObjectId();
  await AuditLog.collection.insertMany([
    { _id: oldId, action: "legacy derived ID", customId: oldReference },
    { _id: missingId, action: "legacy missing ID" },
    {
      _id: longId,
      action: "legacy UUID reference",
      customId: "AUD-550E8400E29B41D4A716446655440000",
    },
  ]);

  await backfillAuditReferences();
  const derivedReplaced = (await AuditLog.findById(oldId))?.customId;
  const missingAssigned = (await AuditLog.findById(missingId))?.customId;
  const longReplaced = (await AuditLog.findById(longId))?.customId;
  assert.ok(derivedReplaced && missingAssigned && longReplaced);
  const assigned = [
    current.customId,
    derivedReplaced,
    missingAssigned,
    longReplaced,
  ];
  assigned.forEach((id) => assert.match(id, shortAuditId));
  assert.equal(new Set(assigned).size, assigned.length);

  await backfillAuditReferences();
  assert.equal((await AuditLog.findById(oldId))?.customId, derivedReplaced);
  assert.equal((await AuditLog.findById(missingId))?.customId, missingAssigned);
  assert.equal((await AuditLog.findById(longId))?.customId, longReplaced);
  assert.equal((await AuditLog.findById(current._id))?.customId, current.customId);
});

test("creating fee drafts for multiple levels saves all or none", async () => {
  const first = await ClassLevel.create({ name: "JSS 1", key: "jss 1", rank: 10 });
  const second = await ClassLevel.create({ name: "JSS 2", key: "jss 2", rank: 20 });
  const start = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const end = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
  const session = await AcademicSession.create({
    name: "New year",
    key: "new year",
    start,
    end,
    terms: [{ name: "First term", start, end }],
  });
  const payload = {
    sessionId: session._id,
    termId: session.terms[0]!._id,
    items: [{ name: "Tuition", amountKobo: 50000 }],
  };
  const invalid = await request("/api/admin/fees", "POST", {
    ...payload,
    levelIds: [first._id, new mongoose.Types.ObjectId()],
  });
  assert.equal(invalid.status, 409);
  assert.equal(await FeeStructure.countDocuments(), 0);

  const saved = await request("/api/admin/fees", "POST", {
    ...payload,
    levelIds: [first._id, second._id],
  });
  assert.equal(saved.status, 201);
  const { data: drafts } = await saved.json();
  assert.deepEqual(
    drafts.map((draft: { scopeLabel: string }) => draft.scopeLabel),
    ["JSS 1", "JSS 2"],
  );
  assert.equal(
    await FeeStructure.countDocuments({ status: "draft", totalKobo: 50000 }),
    2,
  );
});

test("teacher workspace scopes rosters, coursework, reports and communication", async (t) => {
  const timezone = "UTC";
  const today = schoolDate(timezone);
  const yesterday = schoolDate(timezone, new Date(Date.now() - 86400000));
  const deadline = schoolDate(timezone, new Date(Date.now() + 86400000));
  const level = await ClassLevel.create({ name: "JSS 1", key: "jss 1", rank: 10 });
  const arm = await ClassArm.create({ name: "Blue", key: "blue", levelId: level._id });
  const year = await AcademicSession.create({
    name: "School year", key: "school year", start: yesterday, end: deadline,
    terms: [{ name: "First term", start: yesterday, end: deadline,
      calendar: [{ kind: "holiday", name: "Holiday", start: yesterday, end: yesterday }] }],
  });
  const termId = year.terms[0]!._id;
  await School.updateOne({ _id: "school" }, {
    activeSessionId: year._id, activeTermId: termId, timezone, weekendDays: [],
  });
  const teacher = await Teacher.create({ firstName: "Class", lastName: "Teacher", email: "teacher@example.test", status: "active" });
  const other = await Teacher.create({ firstName: "Other", lastName: "Teacher", email: "other@example.test", status: "active" });
  const [math, art, music] = await Subject.create([
    { name: "Math", code: "MAT", key: "math" },
    { name: "Art", code: "ART", key: "art" },
    { name: "Music", code: "MUS", key: "music" },
  ]);
  const scope = { sessionId: year._id, termId, armId: arm._id, className: "JSS 1 Blue", current: true, teacherName: "Class Teacher" };
  const [classDuty, subjectDuty] = await TeacherAssignment.create([
    { ...scope, teacherId: teacher._id },
    { ...scope, teacherId: teacher._id, subjectId: art!._id, subjectName: art!.name },
  ]);
  const students = await Student.create(["A", "B"].map((name) => ({
    firstName: name, lastName: "Student", email: `${name.toLowerCase()}@example.test`, password: pass, status: "active",
  })));
  const enrollments = await Enrollment.create(students.map(({ _id }) => ({ ...scope, studentId: _id, levelId: level._id })));
  const enrollmentIds = enrollments.map(({ _id }) => String(_id));
  const parent = await Parent.create({
    firstName: "Parent", lastName: "Account", email: "parent@example.test", status: "active",
    pendingChildren: [students[0]!._id],
  });
  const teacherCookie = (id: mongoose.Types.ObjectId) => `teacher_token=${signAccessToken(String(id), "teacher", 0)}; csrf_token=test-csrf`;
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const base = "/api/teacher/assignments";
  const classPath = `${base}/${classDuty!._id}`;
  const subjectPath = `${base}/${subjectDuty!._id}`;
  async function expectTeacher(path: string, status: number, method = "GET", body?: object, id = teacher._id) {
    const response = await request(path, method, body, teacherCookie(id));
    const json = await response.json();
    assert.equal(response.status, status, JSON.stringify(json));
    return json.data;
  }
  assert.equal((await expectTeacher(base, 200)).length, 2);
  assert.equal((await expectTeacher(classPath, 200)).roster.length, 2);
  await expectTeacher(classPath, 404, "GET", undefined, other._id);
  await expectTeacher(`${subjectPath}/relationships`, 404);
  await expectTeacher(`${classPath}/relationships`, 400, "POST", { studentId: students[0]!._id, parentId: parent._id });
  await expectTeacher(`${classPath}/relationships`, 200, "POST", { studentId: students[0]!._id, parentId: parent._id, verified: true });
  assert.equal((await expectTeacher(`${classPath}/relationships`, 200))[0].status, "approved");
  await expectTeacher(`${classPath}/offerings`, 200, "PATCH", {
    version: 0, deadline, subjects: [
      { subjectId: math!._id, compulsory: true },
      { subjectId: art!._id, compulsory: false },
      { subjectId: music!._id, compulsory: false },
    ],
  });
  const studentCookie = `student_token=${signAccessToken(String(students[0]!._id), "student", 0)}; csrf_token=test-csrf`;
  const studentSubjects = await request("/api/student/subjects", "GET", undefined, studentCookie);
  assert.equal(studentSubjects.status, 200);
  assert.equal((await studentSubjects.json()).data.canEdit, true);
  const compulsoryChange = await request("/api/student/subjects", "PATCH", {
    version: 1, previousIds: [], subjectIds: [math!._id],
  }, studentCookie);
  assert.equal(compulsoryChange.status, 400);
  const change = { enrollmentIds, subjectIds: [art!._id, music!._id], operation: "add", reason: "Verified class selections" };
  await expectTeacher(`${classPath}/subjects`, 409, "POST", { ...change, enrollmentIds: [enrollmentIds[0], new mongoose.Types.ObjectId()] });
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 0);
  await expectTeacher(`${classPath}/subjects`, 200, "POST", change);
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 2);
  await expectTeacher(`${classPath}/subjects`, 409, "POST", { ...change, subjectIds: [math!._id], operation: "remove" });

  const register = { date: today, version: 0, rosterIds: enrollmentIds, presentIds: [enrollmentIds[0]] };
  await expectTeacher(`${classPath}/attendance`, 409, "PATCH", { ...register, date: yesterday });
  await expectTeacher(`${subjectPath}/attendance`, 409, "PATCH", register);
  await expectTeacher(`${subjectPath}/meetings`, 200, "PATCH", { version: 0, dates: [today] });
  await expectTeacher(`${subjectPath}/attendance`, 200, "PATCH", register);
  await expectTeacher(`${classPath}/attendance`, 200, "PATCH", { ...register, presentIds: enrollmentIds });
  await expectTeacher(`${subjectPath}/attendance`, 400, "PATCH", { ...register, version: 1 });
  await expectTeacher(`${subjectPath}/attendance`, 200, "PATCH", { ...register, version: 1, presentIds: [], reason: "Corrected the register" });
  await expectTeacher(`${subjectPath}/attendance`, 409, "PATCH", { ...register, version: 1, reason: "Stale register" });
  assert.equal((await expectTeacher(`${classPath}/attendance?date=${today}`, 200)).summary[0].present, 1);
  assert.equal((await expectTeacher(`${subjectPath}/attendance?date=${today}`, 200)).summary[0].absent, 1);

  const mathDuty = await TeacherAssignment.create({ ...scope, teacherId: teacher._id, subjectId: math!._id, subjectName: math!.name });
  const mathPath = `${base}/${mathDuty._id}`;
  const weekday = new Date(today+"T00:00:00Z").getUTCDay();
  const hours = {version:0,days:[{day:weekday,opens:"07:30",starts:"08:00",closes:"15:00",breaks:[{start:"10:00",end:"10:30"}]}]};
  assert.equal((await request("/api/admin/timetable","PATCH",hours)).status,200);
  const saveWeekly = (path:string,expected:number,start:string,end:string,id=teacher._id,version=0) =>
    expectTeacher(path+"/meetings",expected,"PATCH",{version,weekly:[{day:weekday,start,end}]},id);
  await saveWeekly(subjectPath,409,"09:30","10:10",teacher._id,1);
  await saveWeekly(subjectPath,200,"09:00","09:30",teacher._id,1);
  const musicDuty = await TeacherAssignment.create({...scope,teacherId:other._id,subjectId:music!._id,subjectName:"Music"});
  await saveWeekly(base+"/"+musicDuty._id,200,"09:00","09:30",other._id);
  await saveWeekly(mathPath,409,"09:05","09:15");
  const third = await Teacher.create({firstName:"Math",lastName:"Teacher",email:"math@example.test",status:"active"});
  await TeacherAssignment.updateOne({_id:mathDuty._id},{teacherId:third._id});
  await saveWeekly(mathPath,409,"09:05","09:15",third._id);
  await TeacherAssignment.updateOne({_id:mathDuty._id},{teacherId:teacher._id});
  const otherArm = new mongoose.Types.ObjectId();
  const secondDuty = await TeacherAssignment.create({...scope,armId:otherArm,teacherId:teacher._id,subjectId:art!._id,subjectName:"Art"});
  const {ClassOfferings} = await import("../src/models/teaching.model.js");
  await ClassOfferings.create({...scope,armId:otherArm,version:1,deadline,subjects:[{subjectId:art!._id,name:"Art",compulsory:false}]});
  await saveWeekly(base+"/"+secondDuty._id,409,"09:00","09:30");
  await saveWeekly(mathPath,200,"09:30","10:00");
  await expectTeacher(mathPath+"/meetings",200,"PATCH",{version:1,weekly:[{day:weekday,start:"09:30",end:"10:00"},{day:weekday,start:"11:00",end:"11:30"}]});
  await expectTeacher(mathPath+"/attendance",409,"PATCH",{...register,period:"09:45"});
  await expectTeacher(mathPath+"/attendance",200,"PATCH",{...register,period:"09:30"});
  await expectTeacher(mathPath+"/attendance",200,"PATCH",{...register,version:1,period:"11:00",presentIds:[]});
  assert.equal((await expectTeacher(mathPath+"/attendance?date="+today+"&period=09:30",200)).entries[0].present,true);
  assert.equal((await expectTeacher(mathPath+"/attendance?date="+today+"&period=11:00",200)).entries[0].present,false);
  const table = await (await request("/api/student/timetable","GET",undefined,studentCookie)).json();
  assert.equal(table.data.rows.length,4);
  const linkedCookie = "parent_token="+signAccessToken(String(parent._id),"parent",0)+"; csrf_token=test-csrf";
  assert.equal((await (await request("/api/parent/timetable?studentId="+students[0]!._id,"GET",undefined,linkedCookie)).json()).data.rows.length,4);
  assert.equal((await request("/api/parent/timetable?studentId="+students[1]!._id,"GET",undefined,linkedCookie)).status,404);
  assert.equal((await request("/api/admin/timetable","PATCH",{...hours,version:1,days:[{...hours.days[0],closes:"09:45",breaks:[]}]})).status,409);

  await expectTeacher(`${classPath}/subjects`, 200, "POST", { ...change, subjectIds: [music!._id], operation: "remove" });
  const assessment = { version: 0, components: [
    { label: "Portfolio", kind: "assignment", marks: "40" }, { label: "Exam", kind: "exam", marks: "60" },
  ] };
  await expectTeacher(`${classPath}/assessment`, 403, "PATCH", assessment);
  await expectTeacher(`${subjectPath}/assessment`, 400, "PATCH", {
    ...assessment, components: [{ label: "Exam", kind: "exam", marks: "90" }],
  });
  await expectTeacher(`${subjectPath}/assessment`, 200, "PATCH", assessment);
  await expectTeacher(`${mathPath}/assessment`, 200, "PATCH", {
    version: 0, components: [{ label: "Test 1", kind: "test", marks: "100" }],
  });
  const [artBook] = await expectTeacher(`${subjectPath}/coursework`, 200);
  const [mathBook] = await expectTeacher(`${mathPath}/coursework`, 200);
  const component = (path: string, book: { _id: string; components: { _id: string }[] }, index: number) =>
    `${path}/coursework/${book._id}/components/${book.components[index]!._id}`;
  const portfolio = component(subjectPath, artBook, 0);
  const exam = component(subjectPath, artBook, 1);
  await expectTeacher(`${portfolio}/assignment`, 200, "PATCH", { version: 1, instructions: "Submit your artwork", deadline, status: "draft" });
  assert.deepEqual((await (await request("/api/student/coursework", "GET", undefined, studentCookie)).json()).data, []);
  await expectTeacher(`${portfolio}/assignment`, 200, "PATCH", { version: 2, instructions: "Submit your artwork", deadline, status: "published" });
  const [task] = (await (await request("/api/student/coursework", "GET", undefined, studentCookie)).json()).data;
  assert.equal(task.instructions, "Submit your artwork");
  assert.equal(task.scores, undefined);
  const submissionPath = `/api/student/coursework/${task.bookId}/components/${task.componentId}/submission`;
  assert.equal((await request(submissionPath, "POST", undefined, studentCookie)).status, 400);
  const { v2: cloudinary } = await import("cloudinary");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic", CLOUDINARY_API_KEY: "synthetic", CLOUDINARY_API_SECRET: "synthetic",
  });
  t.mock.method(cloudinary.uploader, "upload_stream", (options, callback) => ({
    end: () => callback(undefined, { public_id: options.public_id, format: "png" }),
  }));
  const work = new FormData();
  const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jX1sAAAAASUVORK5CYII=", "base64"));
  work.set("photos", new Blob([png], { type: "image/png" }), "art.png");
  const upload = await fetch(origin + submissionPath, {
    method: "POST", body: work, headers: { cookie: studentCookie, "x-csrf-token": "test-csrf" },
  });
  assert.equal(upload.status, 201, await upload.text());
  assert.equal((await expectTeacher(`${portfolio}/submissions`, 200))[0].imageCount, 1);
  const photo = await fetch(origin + `${portfolio}/submissions/${enrollmentIds[0]}/photos/0`, {
    redirect: "manual", headers: { cookie: teacherCookie(teacher._id) },
  });
  assert.equal(photo.status, 302);
  assert.match(photo.headers.get("location") ?? "", /^https:\/\/api\.cloudinary\.com\//);
  await expectTeacher(`${portfolio}/publication`, 409, "PATCH", { version: 3, published: true });
  const scores = (marks: string) => enrollmentIds.map((enrollmentId) => ({ enrollmentId, marks }));
  await expectTeacher(`${portfolio}/scores`, 400, "PATCH", { version: 3, changes: scores("40.01") });
  const scoreRows = [["Admission Number", "Score"], ...students.map((student) => [student.StudentID!, "0"])];
  const xlsxRows = scoreRows.map((row, index) => `<row r="${index + 1}">${row.map((value, column) =>
    `<c r="${column ? "B" : "A"}${index + 1}" t="inlineStr"><is><t>${value}</t></is></c>`).join("")}</row>`).join("");
  const xlsx = scoreDocument({
    "xl/workbook.xml": '<workbook><sheets><sheet name="Marks" r:id="rId1"/></sheets></workbook>',
    "xl/_rels/workbook.xml.rels": '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>',
    "xl/worksheets/sheet1.xml": `<worksheet><sheetData>${xlsxRows}</sheetData></worksheet>`,
  });
  const docxRows = scoreRows.map((row) => `<w:tr>${row.map((value) =>
    `<w:tc><w:p><w:r><w:t>${value}</w:t></w:r></w:p></w:tc>`).join("")}</w:tr>`).join("");
  const docx = scoreDocument({ "word/document.xml": `<w:document><w:body><w:tbl>${docxRows}</w:tbl></w:body></w:document>` });
  async function previewImport(file: Blob, name: string) {
    const form = new FormData();
    form.set("file", file, name);
    const response = await fetch(origin + `${portfolio}/imports/preview`, {
      method: "POST", headers: { cookie: teacherCookie(teacher._id), "x-csrf-token": "test-csrf" }, body: form,
    });
    const json = await response.json();
    assert.equal(response.status, 200, JSON.stringify(json));
    assert.ok(json.data.rows.every((row: { error: string }) => !row.error));
    return json.data;
  }
  const preview = await previewImport(xlsx, "marks.xlsx");
  assert.equal((await previewImport(docx, "marks.docx")).hash, preview.hash);
  await expectTeacher(`${portfolio}/imports/confirm`, 409, "POST", { version: 3, hash: preview.hash, changes: scores("1") });
  await expectTeacher(`${portfolio}/imports/confirm`, 200, "POST", { version: 3, hash: preview.hash, changes: scores("0") });
  async function readScores(cookie = studentCookie, query = "") {
    const response = await request(`/api/student/scores${query}`, "GET", undefined, cookie);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return (await response.json()).data as { assessment: string; units: number; maxUnits: number }[];
  }
  assert.deepEqual(await readScores(), []);
  await expectTeacher(`${portfolio}/publication`, 200, "PATCH", { version: 4, published: true });
  assert.deepEqual((await readScores()).map(({ assessment, units }) => [assessment, units]), [["Portfolio", 0]]);
  await expectTeacher(`${portfolio}/scores`, 400, "PATCH", { version: 5, changes: scores("34") });
  await expectTeacher(`${portfolio}/scores`, 200, "PATCH", { version: 5, changes: scores("34"), reason: "Corrected grading sheet" });
  await expectTeacher(`${exam}/scores`, 200, "PATCH", { version: 6, changes: [
    { enrollmentId: enrollmentIds[0], marks: "55" }, { enrollmentId: enrollmentIds[1], marks: "48" },
  ] });
  await expectTeacher(`${exam}/publication`, 403, "PATCH", { version: 7, published: true });
  assert.equal((await readScores()).some(({ assessment }) => assessment === "Exam"), false);
  const classExam = component(classPath, artBook, 1);
  await expectTeacher(`${classExam}/scores`, 403, "PATCH", { version: 7, changes: scores("55") });
  await expectTeacher(`${component(classPath, artBook, 1)}/publication`, 200, "PATCH", { version: 7, published: true });
  assert.equal((await readScores()).some(({assessment}) => assessment === "Exam"), false, "Exam marks require a settled assessment");
  await FeeAssessment.create(enrollments.map((enrollment) => ({ studentId:enrollment.studentId,enrollmentId:enrollment._id,
    sessionId:year._id,termId,sessionName:year.name,termName:"First term",className:"JSS 1 Blue",status:"configured",totalKobo:0 })));
  assert.equal((await readScores(studentCookie, `?studentId=${students[1]!._id}`)).find(({ assessment }) => assessment === "Exam")?.units, 5500);
  const otherStudentCookie = `student_token=${signAccessToken(String(students[1]!._id), "student", 0)}; csrf_token=test-csrf`;
  assert.equal((await readScores(otherStudentCookie)).find(({ assessment }) => assessment === "Exam")?.units, 4800);
  await expectTeacher(`${component(mathPath, mathBook, 0)}/scores`, 200, "PATCH", { version: 1, changes: scores("60") });
  const mathPublication = `${component(classPath, mathBook, 0)}/publication`;
  await expectTeacher(mathPublication, 200, "PATCH", { version: 2, published: true });
  assert.equal((await readScores()).find(({ assessment }) => assessment === "Test 1")?.units, 6000);
  await expectTeacher(mathPublication, 200, "PATCH", { version: 3, published: false, reason: "Check the recorded marks" });
  assert.equal((await readScores()).some(({ assessment }) => assessment === "Test 1"), false);
  await expectTeacher(mathPublication, 200, "PATCH", { version: 4, published: true });
  assert.equal((await request("/api/admin/grading-scale", "PATCH", { version: 0, bands: [{ minimum: "0", label: "E" }, { minimum: "80", label: "A" }] })).status, 200);
  await expectTeacher(`${classPath}/promotions/${enrollmentIds[0]}`, 200, "PATCH", {
    levelId: level._id, armId: arm._id, departmentId: "", decision: "repeat", reason: "Repeat this level",
  });
  const reportPath = `${classPath}/reports/${enrollmentIds[0]}`;
  await expectTeacher(reportPath, 200, "PATCH", { version: 0, comment: "Good participation", submit: true });
  const [report] = await expectTeacher(`${classPath}/reports`, 200);
  assert.equal(report.snapshot.subjects.length, 2);
  const reviewPath = `/api/admin/reports/${report._id}`;
  assert.equal((await request(reviewPath, "PATCH", { version: 1, decision: "return", reason: "Expand the comment" })).status, 200);
  await expectTeacher(reportPath, 200, "PATCH", { version: 2, comment: "Good participation in practical sessions", submit: true });
  assert.equal(report.snapshot.position, 1);
  assert.equal((await request("/api/admin/reports/approve","POST",{reports:[{id:report._id,version:3},{id:new mongoose.Types.ObjectId(),version:0}]})).status,404);
  assert.equal((await request("/api/admin/reports/approve","POST",{reports:[{id:report._id,version:3}]})).status,200);
  assert.equal((await request(reviewPath, "PATCH", { version: 4, decision: "publish" })).status, 200);
  await expectTeacher(`${portfolio}/scores`, 409, "PATCH", { version: 8, changes: scores("35"), reason: "Would change a published report" });

  await expectTeacher(`${subjectPath}/notes`, 201, "POST", { studentId: students[0]!._id, body: "Bring the art portfolio." });
  assert.equal((await expectTeacher(`${classPath}/notes`, 200))[0].body, "Bring the art portfolio.");
  assert.equal((await expectTeacher(`${classPath}/students/${students[0]!._id}`, 200)).name, "A Student");
  const parentCookie = `parent_token=${signAccessToken(String(parent._id), "parent", 0)}; csrf_token=test-csrf`;
  const thread = `${classPath}/messages/${students[0]!._id}/${parent._id}`;
  await expectTeacher(thread, 201, "POST", { body: "Please check the coursework notice." });
  const familyThread = `/api/parent/messages/${students[0]!._id}`;
  assert.equal((await (await request(familyThread, "GET", undefined, parentCookie)).json()).data.length, 1);
  assert.equal((await request(familyThread, "POST", { body: "Thank you" }, parentCookie)).status, 201);
  assert.equal((await expectTeacher(thread, 200)).length, 2);
  await expectTeacher(`${classPath}/notices`, 201, "POST", { title: "Class notice", body: "Bring your books.", audience: "both" });
  assert.equal((await (await request("/api/student/notices", "GET", undefined, studentCookie)).json()).data.length, 1);
  const notices = (await (await request("/api/parent/notices", "GET", undefined, parentCookie)).json()).data;
  assert.ok(notices.some((item: {title:string}) => item.title === "Student link approved"));
  assert.ok(notices.some((item: {title:string}) => item.title === "Class notice"));
  await Parent.updateOne({ _id: parent._id }, { $pull: { children: students[0]!._id } });
  assert.equal((await request(familyThread, "GET", undefined, parentCookie)).status, 404);

  await expectTeacher(`${classPath}/subjects`, 200, "POST", { ...change, operation: "remove" });
  assert.equal((await expectTeacher(subjectPath, 200)).roster.length, 0);
  assert.equal((await expectTeacher(`${subjectPath}/attendance?date=${today}`, 200)).entries.length, 2);
  assert.ok(await AuditLog.exists({ teacher: teacher._id, action: "attendance corrected" }));
  await TeacherAssignment.updateOne({ _id: classDuty!._id }, { current: false });
  await expectTeacher(classPath, 404);
});

test("non-super admins and anonymous users cannot create or read staff", async () => {
  for (const role of ["finance", "admissions", "records"]) {
    await Admin.updateOne({ _id: adminId }, { role });
    assert.equal(
      (await request("/api/v1/staff", "POST", { category: "teacher" })).status,
      403,
    );
    assert.equal((await request("/api/v1/staff")).status, 403);
    assert.equal(
      (
        await request("/api/v1/staff/admin/" + adminId, "PATCH", {
          role: "superadmin",
          version: 0,
          reason: "attempt",
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (await request("/api/v1/staff", "GET", undefined, "")).status,
    401,
  );
});
test("An admin can recover a missing CSRF cookie and resend an invitation", async () => {
  const invited = await request("/api/admin/staff", "POST", {
    category: "teacher",
    firstName: "New",
    lastName: "Teacher",
    email: "invite@example.test",
  });
  assert.equal(invited.status, 201);
  const { id } = (await invited.json()).data;
  const path = `/api/admin/staff/teacher/${id}/invite`;
  const cookie = adminCookie.split(";")[0]!;
  const rejected = await request(path, "POST", {}, cookie);
  assert.equal(rejected.status, 403);
  assert.equal((await rejected.json()).code, "INVALID_CSRF_TOKEN");
  assert.equal(await EmailJob.countDocuments({ accountId: id }), 1);

  const endpoint = "/api/auth/admin/csrf";
  assert.equal((await request(endpoint, "GET", undefined, "")).status, 401);
  const recovery = await request(endpoint, "GET", undefined, cookie);
  assert.equal(recovery.status, 204);
  const token = recovery.headers.get("x-csrf-token");
  assert.ok(token);
  assert.match(
    recovery.headers.get("set-cookie") ?? "",
    new RegExp(`^csrf_token=${token};`),
  );
  const resent = await request(
    path,
    "POST",
    {},
    `${cookie}; csrf_token=${token}`,
    { "x-csrf-token": token },
  );
  assert.equal(resent.status, 202, await resent.text());
  assert.equal(await EmailJob.countDocuments({ accountId: id }), 2);
});

test("CSRF, foreign origin, unexpected fields and invalid ID are rejected", async () => {
  assert.equal(
    (
      await request(
        "/api/v1/staff",
        "POST",
        { category: "teacher" },
        adminCookie.replace("; csrf_token=test-csrf", ""),
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/v1/staff", "POST", {}, adminCookie, {
        origin: "https://foreign.example.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request("/api/v1/staff", "POST", {
        category: "teacher",
        role: "superadmin",
        password: "injected",
      })
    ).status,
    400,
  );
  assert.equal((await request("/api/v1/staff/admin/invalid")).status, 400);
});
test("last Super Admin protection and optimistic concurrency prevent unsafe updates", async () => {
  assert.equal(
    (
      await request("/api/v1/staff/admin/" + adminId, "PATCH", {
        status: "suspended",
        version: 0,
        reason: "test",
      })
    ).status,
    409,
  );
  const { id } = await invite();
  assert.equal(
    (
      await request("/api/v1/staff/admin/" + id, "PATCH", {
        firstName: "Changed",
        version: 9,
        reason: "stale",
      })
    ).status,
    409,
  );
  assert.equal((await Admin.findById(id))!.firstName, "New");
});
test("status change revokes tokens and expelled staff cannot be reinstated", async () => {
  const teacher = await Teacher.create({
    firstName: "Test",
    lastName: "Teacher",
    email: "teacher@example.test",
    status: "active",
    password: await bcrypt.hash(pass, 4),
    profilePhoto: { publicId: "synthetic/photo" },
  });
  const cookie =
    "teacher_token=" + signAccessToken(teacher._id.toString(), "teacher", 0);
  assert.equal(
    (await request("/api/auth/teacher/me", "GET", undefined, cookie)).status,
    200,
  );
  assert.equal(
    (
      await request("/api/v1/staff/teacher/" + teacher._id, "PATCH", {
        status: "expelled",
        version: 0,
        reason: "test expulsion",
      })
    ).status,
    200,
  );
  assert.equal(
    (await request("/api/auth/teacher/me", "GET", undefined, cookie)).status,
    401,
  );
  assert.equal(
    (
      await request("/api/v1/staff/teacher/" + teacher._id, "PATCH", {
        status: "active",
        version: 1,
        reason: "undo",
      })
    ).status,
    409,
  );
});
test("teacher setup requires private photo and expired links are denied", async () => {
  const { token } = await invite("teacher");
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass, phone: "+2348012345678" },
        "",
        { "x-account-token": token },
      )
    ).status,
    400,
  );
  await AccountToken.updateOne({}, { expiresAt: new Date(Date.now() - 1000) });
  assert.equal(
    (
      await request("/api/v1/account/link", "GET", undefined, "", {
        "x-account-token": token,
      })
    ).status,
    400,
  );
});
test("failed multi-record invitation rolls back account, token, history and outbox", async () => {
  const original = process.env.EMAIL_ENCRYPTION_KEY;
  process.env.EMAIL_ENCRYPTION_KEY = "invalid";
  try {
    const result = await request("/api/v1/staff", "POST", {
      category: "teacher",
      firstName: "Test",
      lastName: "Rollback",
      email: "rollback@example.test",
    });
    assert.equal(result.status, 503);
  } finally {
    process.env.EMAIL_ENCRYPTION_KEY = original!;
  }
  assert.equal(await Teacher.countDocuments(), 0);
  assert.equal(await AccountToken.countDocuments(), 0);
  assert.equal(await EmailJob.countDocuments(), 0);
});
test("admin-triggered reset is private, single-use and revokes old sessions", async () => {
  const result = await request("/api/v1/accounts/reset", "POST", {
    category: "admin",
    email: "owner@example.test",
  });
  assert.equal(result.status, 202);
  const job = await EmailJob.findOne({}).select("+encryptedBody");
  assert.ok(job);
  const token = decrypt(job.encryptedBody).match(/setup#([a-f0-9]{64})/)![1]!;
  assert.equal(
    (
      await request(
        "/api/v1/account/complete",
        "POST",
        { password: pass },
        "",
        { "x-account-token": token },
      )
    ).status,
    200,
  );
  assert.equal((await request("/api/auth/admin/me")).status, 401);
});
test("the original refresh flow accepts the same valid token without rotation", async () => {
  const login = await request("/api/auth/admin/login", "POST", { email: "owner@example.test", password: pass, rememberMe: true }, "");
  assert.equal(login.status, 200);
  const refresh = login.headers.getSetCookie().find(cookie => cookie.startsWith("refresh_token="))!.split(";")[0]!;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const renewed = await request("/api/auth/admin/refresh", "POST", {}, refresh);
    assert.equal(renewed.status, 200);
    assert.ok(!renewed.headers.getSetCookie().some(cookie => cookie.startsWith("refresh_token=")));
  }
  assert.equal((await Admin.findById(adminId).select("+sessionVersion"))!.sessionVersion, 0);
});

test("Gmail worker records actual adapter success and failure without network delivery", async () => {
  const { job } = await invite();
  const nativeFetch = globalThis.fetch;
  const calls: string[] = [];
  mock.method(
    globalThis,
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url === "https://oauth2.googleapis.com/token")
        return new Response(
          JSON.stringify({ access_token: "synthetic-oauth" }),
          { status: 200 },
        );
      if (
        url === "https://gmail.googleapis.com/gmail/v1/users/me/messages/send"
      ) {
        const raw = JSON.parse(init!.body as string).raw;
        assert.match(
          Buffer.from(raw, "base64url").toString(),
          /To: colleague@example.test/,
        );
        return new Response(JSON.stringify({ id: "synthetic-message" }), {
          status: 200,
        });
      }
      return nativeFetch(input, init);
    },
  );
  await deliverNextEmail();
  assert.equal((await EmailJob.findById(job._id))!.status, "sent");
  assert.equal(calls.length, 2);
  mock.restoreAll();
  await EmailJob.updateOne(
    { _id: job._id },
    { status: "pending", encryptedBody: encrypt("test body") },
  );
  mock.method(
    globalThis,
    "fetch",
    async () => new Response("denied", { status: 401 }),
  );
  await deliverNextEmail();
  assert.equal((await EmailJob.findById(job._id))!.status, "failed");
  mock.restoreAll();
});
test("password byte limits and image content validation reject unsafe values", () => {
  assert.throws(() => password("short"));
  assert.throws(() => password("a".repeat(73)));
  assert.equal(imageSignature(Buffer.from("<svg><script/></svg>")), false);
  assert.equal(imageSignature(Buffer.from("89504e470d0a1a0a", "hex")), true);
});

test("concurrent Super Admin demotions preserve one operational administrator", async () => {
  const second = await Admin.create({
    firstName: "Second",
    lastName: "Owner",
    email: "second@example.test",
    password: await bcrypt.hash(pass, 4),
    role: "superadmin",
    status: "active",
  });
  const secondCookie =
    "admin_token=" +
    signAccessToken(second._id.toString(), "admin", 0) +
    "; csrf_token=test-csrf";
  const results = await Promise.all([
    request("/api/v1/staff/admin/" + adminId, "PATCH", {
      role: "finance",
      version: 0,
      reason: "Concurrent role change",
    }),
    request(
      "/api/v1/staff/admin/" + second._id,
      "PATCH",
      { role: "finance", version: 0, reason: "Concurrent role change" },
      secondCookie,
    ),
  ]);
  assert.equal(results.filter((result) => result.status === 200).length, 1);
  assert.equal(
    await Admin.countDocuments({ role: "superadmin", status: "active" }),
    1,
  );
});

test("concurrent invitation acceptance consumes the token exactly once", async () => {
  const { token } = await invite();
  const results = await Promise.all([
    request("/api/v1/account/complete", "POST", { password: pass }, "", {
      "x-account-token": token,
    }),
    request("/api/v1/account/complete", "POST", { password: pass }, "", {
      "x-account-token": token,
    }),
  ]);
  assert.deepEqual(results.map((result) => result.status).sort(), [200, 400]);
});

test("profile changes need no version and remain own-account only with role injection rejected", async () => {
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        firstName: "Updated",
      })
    ).status,
    200,
  );
  assert.equal((await Admin.findById(adminId))!.firstName, "Updated");
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        firstName: "Updated again",
      })
    ).status,
    200,
  );
  assert.equal(
    (
      await request("/api/v1/profile/admin", "PATCH", {
        role: "finance",
      })
    ).status,
    400,
  );
  assert.equal(
    (
      await request("/api/v1/profile/teacher", "PATCH", {
        firstName: "Injected",
      })
    ).status,
    401,
  );
});

test("one-time provisioning creates one school and refuses a second run", async () => {
  const { execFile } = await import("node:child_process");
  const { promisify } = await import("node:util");
  const execute = promisify(execFile);
  const args = ["--import", "tsx", "src/scripts/provision.ts"];
  const env = {
    ...process.env,
    MONGODB_URI: replica.getUri("provision_fixture"),
    SCHOOL_NAME: "Provision Fixture School",
    PROVISION_FIRST_NAME: "Initial",
    PROVISION_LAST_NAME: "Owner",
    PROVISION_EMAIL: "initial@example.test",
    PROVISION_PASSWORD: pass,
  };
  const output = await execute(process.execPath, args, {
    env,
    encoding: "utf8",
    timeout: 30000,
  });
  assert.match(output.stdout, /provisioned/);
  await assert.rejects(
    () =>
      execute(process.execPath, args, {
        env,
        encoding: "utf8",
        timeout: 30000,
      }),
    (error: unknown) => {
      const failure = error as { code?: number; stderr?: string };
      return (
        failure.code === 1 &&
        Boolean(failure.stderr?.includes("School already provisioned"))
      );
    },
  );
});

test("teacher can upload a protected photo and complete onboarding using the media adapter", async () => {
  const { Writable } = await import("node:stream");
  const { v2: cloudinary } = await import("cloudinary");
  const { token, id } = await invite("teacher");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  mock.method(cloudinary.uploader, "upload_stream", (options, callback) => {
    assert.equal(options.type, "authenticated");
    return new Writable({
      write(_chunk, _encoding, next) {
        next();
      },
      final(next) {
        callback(null, { public_id: options.public_id, format: "png" });
        next();
      },
    });
  });
  try {
    const form = new FormData();
    form.set(
      "photo",
      new Blob([Buffer.from("89504e470d0a1a0a", "hex")], { type: "image/png" }),
      "photo.png",
    );
    const upload = await fetch(base + "/api/v1/account/photo", {
      method: "POST",
      headers: { "x-account-token": token },
      body: form,
    });
    assert.equal(
      upload.status,
      200,
      JSON.stringify(await upload.clone().json()),
    );
    assert.equal(
      (
        await request(
          "/api/v1/account/complete",
          "POST",
          { password: pass, phone: "+2348012345678" },
          "",
          { "x-account-token": token },
        )
      ).status,
      200,
    );
    const teacher = await Teacher.findById(id);
    assert.equal(teacher!.status, "active");
    assert.match(teacher!.profilePhoto!.publicId!, /^staff\/[a-f0-9]{64}$/);
    assert.equal(teacher!.profilePhoto!.url, undefined);
    assert.equal(await MediaCleanup.countDocuments(), 0);
  } finally {
    mock.restoreAll();
  }
});

test("abandoned private photo cleanup is durable and retries failed deletes", async () => {
  const { v2: cloudinary } = await import("cloudinary");
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  const job = await MediaCleanup.create({
    publicId: "staff/abandoned",
    notBefore: new Date(Date.now() - 1000),
  });
  mock.method(cloudinary.uploader, "destroy", async () => {
    throw new Error("Synthetic provider failure");
  });
  await cleanupNextPhoto();
  assert.ok(await MediaCleanup.findById(job._id));
  mock.restoreAll();
  await MediaCleanup.updateOne(
    { _id: job._id },
    { notBefore: new Date(Date.now() - 1000) },
  );
  mock.method(cloudinary.uploader, "destroy", async (id, options) => {
    assert.equal(id, "staff/abandoned");
    assert.equal(options.type, "authenticated");
    return { result: "ok" };
  });
  try {
    await cleanupNextPhoto();
    assert.equal(await MediaCleanup.countDocuments(), 0);
  } finally {
    mock.restoreAll();
  }
});

test("Staff details include signed photo URLs and the staff list can filter resigned teachers", async () => {
  Object.assign(process.env, {
    CLOUDINARY_CLOUD_NAME: "synthetic",
    CLOUDINARY_API_KEY: "synthetic",
    CLOUDINARY_API_SECRET: "synthetic",
  });
  const teacher = await Teacher.create({
    firstName: "Former",
    lastName: "Teacher",
    email: "former@example.test",
    status: "resigned",
    profilePhoto: { publicId: "staff/former", format: "jpg" },
  });
  const path = `/api/admin/staff/teacher/${teacher._id}`;
  const detail = await request(path);
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get("cache-control"), "private, no-store");
  const { account, photoUrl } = (await detail.json()).data;
  assert.equal(account.profilePhoto, undefined);
  const url = new URL(photoUrl);
  assert.equal(url.origin, "https://api.cloudinary.com");
  assert.equal(url.searchParams.get("type"), "authenticated");
  assert.ok(url.searchParams.get("signature"));
  assert.equal((await request(path + "/photo")).status, 404);

  const adminDetail = await request(`/api/admin/staff/admin/${adminId}`);
  assert.equal((await adminDetail.json()).data.photoUrl, null);

  const list = await request("/api/admin/staff?category=teacher&status=resigned");
  assert.equal(list.status, 200);
  const { items, total } = (await list.json()).data;
  assert.equal(total, 1);
  assert.equal(items[0]._id, teacher.id);
});

test("Records directory contains names only and records admins cannot access staff details", async () => {
  await Teacher.create({
    firstName: "Directory",
    lastName: "Teacher",
    email: "private@example.test",
    status: "active",
    phone: "+2348012345678",
  });
  await Admin.updateOne({ _id: adminId }, { role: "records" });
  const response = await request("/api/admin/teachers/directory");
  assert.equal(response.status, 200);
  const data = (await response.json()).data;
  assert.equal(data.total, 1);
  assert.deepEqual(Object.keys(data.items[0]).sort(), [
    "_id",
    "firstName",
    "lastName",
  ]);
  assert.equal(
    (await request("/api/admin/staff/admin/" + adminId)).status,
    403,
  );
});

test("family decisions, targeted alerts and effective-dated placements",async () => {
  const student = await Student.create({firstName:"Ada",lastName:"Learner",email:"ada@example.test",status:"pending",password:pass});
  const parent = await Parent.create({firstName:"Ada",lastName:"Guardian",email:"family@example.test",status:"active",pendingChildren:[student._id]});
  const parentCookie = "parent_token="+signAccessToken(String(parent._id),"parent",0)+"; csrf_token=test-csrf";
  const level = await ClassLevel.create({name:"JSS 1",key:"jss1",rank:1});
  const next = await ClassLevel.create({name:"JSS 2",key:"jss2",rank:2});
  const studentPath="/api/admin/students/"+student._id;
  const relation="/api/admin/parents/"+parent._id+"/children/"+student._id;
  async function check(path:string,status:number,method:string,body?:object,cookie=adminCookie) {
    const response=await request(path,method,body,cookie);
    const result=await response.text();
    assert.equal(response.status,status,result);
    return result ? JSON.parse(result).data : undefined;
  }
  await check(studentPath+"/placement",200,"PATCH",{operation:"correct",levelId:level._id,reason:"Applicant correction"});
  assert.equal((await Student.findById(student._id))?.class,"JSS 1");
  await check(relation,200,"PATCH",{decision:"reject"});
  await Student.updateOne({_id:student._id},{status:"active"});
  const current=await Parent.findById(parent._id).orFail();
  await check(relation+"/override",200,"PATCH",{version:current.__v,decision:"approved",reason:"Guardian documents verified"});
  await check(relation+"/override",409,"PATCH",{version:current.__v,decision:"rejected",reason:"Stale request"});
  const admissionsAdmin = await Admin.create({firstName:"Review",lastName:"Admin",email:"admissions@example.test",role:"admissions",status:"active"});
  const admissionsCookie = "admin_token="+signAccessToken(String(admissionsAdmin._id),"admin",0)+"; csrf_token=test-csrf";
  await check(relation+"/override",403,"PATCH",{decision:"rejected",reason:"No authority",version:current.__v+1},admissionsCookie);
  const audit = await AuditLog.findOne({action:"guardian decision overridden",targetId:parent._id}).lean();
  assert.equal(audit?.details?.before.status,"rejected");
  assert.equal(audit?.details?.after.status,"approved");
  const notices=await check("/api/parent/notices",200,"GET",undefined,parentCookie);
  assert.deepEqual(new Set(notices.map((n:{title:string}) => n.title)),new Set(["Student link rejected","Student link approved"]));
  const year=await AcademicSession.create({name:"School year",key:"year",start:"2026-09-01",end:"2027-07-01",terms:[{name:"Term",start:"2026-09-01",end:"2027-07-01"}]});
  await School.updateOne({_id:"school"},{activeSessionId:year._id,activeTermId:year.terms[0]!._id});
  const enrollment=await Enrollment.create({studentId:student._id,sessionId:year._id,termId:year.terms[0]!._id,levelId:level._id,className:level.name});
  await check(studentPath+"/placement",200,"PATCH",{operation:"promote",levelId:next._id,reason:"Confirmed advancement"});
  const moved=await Enrollment.findById(enrollment._id).orFail();
  assert.equal(moved.placementHistory[0]?.className,level.name);
  assert.equal(moved.placementHistory[0]?.effectiveTo?.getTime(),moved.placementSince?.getTime());
  await check("/api/admin/notifications",202,"POST",{targets:["parents","students"],emails:[parent.email],title:"Family meeting",body:"Meeting confirmed."});
  assert.equal(await EmailJob.countDocuments({subject:"Family meeting",to:parent.email}),1);
  assert.equal(await EmailJob.countDocuments({subject:"Family meeting",to:student.email}),0);
  await check("/api/parent/support-tickets",201,"POST",{category:"general",subject:"School hours",body:"Please confirm closing time"},parentCookie);
  assert.equal(await EmailJob.countDocuments({accountId:adminId,subject:"Support ticket assigned to your department"}),1);
  const teacher=await Teacher.create({firstName:"Test",lastName:"Teacher",email:"teacher@example.test",status:"active"});
  const teacherCookie="teacher_token="+signAccessToken(String(teacher._id),"teacher",0)+"; csrf_token=test-csrf";
  const staffPath="/api/admin/staff/teacher/"+teacher._id;
  await check(staffPath,403,"PATCH",{firstName:"Changed",version:teacher.__v},admissionsCookie);
  const suspendedUntil=new Date(Date.now()+3*86400000).toISOString();
  const learner=await Student.findById(student._id).orFail();
  await check(studentPath,200,"PATCH",{status:"suspended",suspendedUntil,reason:"Temporary suspension",version:learner.__v});
  assert.equal((await Student.findById(student._id))?.suspendedUntil?.toISOString(),suspendedUntil);
  for(const [category,cookie] of [["teacher",teacherCookie],["parent",parentCookie]] as const)
    await check("/api/"+category+"/push-subscription",204,"POST",{endpoint:"https://example.test/"+category,keys:{p256dh:"test-key",auth:"test-auth"}},cookie);
  await check(staffPath,200,"PATCH",{firstName:"New",lastName:"Name",phone:"+2348012345678",version:teacher.__v});
  const edited=await Teacher.findById(teacher._id).orFail();
  assert.deepEqual([edited.firstName,edited.lastName,edited.phone],["New","Name","+2348012345678"]);
});

test("approval enrolls once, audits field values and exposes calendar attendance to the family", async () => {
  const level = await ClassLevel.create({ name: "Primary", key: "primary", rank: 1 });
  const student = await Student.create({ firstName: "Old", lastName: "Name", email: "applicant@example.test",
    password: await bcrypt.hash(pass, 4), levelId: level._id, status: "pending" });
  const path = "/api/admin/students/" + student.id;
  const rejected = await request(path, "PATCH", { status: "rejected", version: 0, reason: "Update contact details" });
  assert.equal(rejected.status, 200, await rejected.text());
  assert.equal(await Enrollment.countDocuments({ studentId: student._id }), 0);
  const application = await request("/api/student/register", "POST", {
    firstName: "Old", lastName: "Name", email: student.email, password: pass, levelId: level._id,
    address: "Family residence", gender: "female",
    contact: { name: "Test Parent", relationship: "mother", phone: "+2348012345678", address: "Family residence" },
  }, "");
  assert.equal(application.status, 201, await application.text());
  const pending = await Student.findById(student._id).orFail();
  assert.equal(pending.status, "pending");
  const approval = { firstName: "New", status: "active", version: pending.__v, reason: "Verified" };
  assert.equal((await request(path, "PATCH", approval)).status, 409);
  assert.equal((await Student.findById(student._id))?.status, "pending");
  const term = { name: "Autumn", start: "2025-09-01", end: "2025-09-07", calendar: [
    { kind: "holiday", name: "Closure", start: "2025-09-03", end: "2025-09-03" },
  ] };
  const session = await AcademicSession.create({ key: "year", name: "Year", start: term.start, end: term.end, terms: [term] });
  const termId = session.terms[0]!._id;
  await School.updateOne({ _id: "school" }, { activeSessionId: session._id, activeTermId: termId, timezone: "UTC", weekendDays: [0, 6] });
  const approved = await request(path, "PATCH", approval);
  assert.equal(approved.status, 200, await approved.text());
  assert.equal((await request(path, "PATCH", approval)).status, 409);
  const enrollment = await Enrollment.findOne({ studentId: student._id }).orFail();
  assert.ok(await FeeAssessment.exists({ enrollmentId: enrollment._id, termId }));
  const audit = await AuditLog.findOne({ targetId: student._id, action: "account status updated", "details.after.status": "active" }).orFail();
  assert.equal(audit.details.before.firstName, "Old");
  assert.equal(audit.details.after.firstName, "New");
  await Enrollment.collection.updateOne({ _id: enrollment._id }, { $set: { createdAt: new Date("2025-09-02T08:00:00Z") } });
  const register = { armId: new mongoose.Types.ObjectId(), termId, sessionId: session._id,
    date: "2025-09-02", entries: [{ studentId: student._id, present: true }] };
  await AttendanceRegister.collection.insertMany([{ ...register, subjectId: null }, { ...register, subjectId: new mongoose.Types.ObjectId() }] as never);
  const parent = await Parent.create({ firstName: "Test", lastName: "Parent", email: "family@example.test", status: "active", children: [student._id] });
  const cookie = "parent_token=" + signAccessToken(parent.id, "parent", 0) + "; csrf_token=test-csrf";
  const response = await request("/api/parent/children/" + student.id + "/attendance", "GET", undefined, cookie);
  const [row] = (await response.json()).data;
  assert.equal(row.eligibleDays, 3);
  assert.equal(row.recordedDays, 1);
  assert.equal(row.present, 1);
  assert.equal(row.records.length, 2);
  const notice = await AccountNotification.create({ category: "parent", accountId: parent._id, title: "Reminder", body: "Meeting" });
  const notices = "/api/parent/notices";
  assert.equal((await (await request(notices + "?q=Meeting&read=unread", "GET", undefined, cookie)).json()).data.length, 1);
  assert.equal((await request(notices + "/" + notice.id + "/read", "POST", {}, cookie)).status, 200);
  assert.equal((await (await request(notices + "?read=unread", "GET", undefined, cookie)).json()).data.length, 0);
  assert.equal((await request(notices + "/" + notice.id, "DELETE", {}, cookie)).status, 204);
  const profile = await request("/api/parent/profile/parent", "PATCH", { firstName: "Updated" }, cookie);
  assert.equal(profile.status, 200);
  const history = await AuditLog.findOne({ targetId: parent._id, action: "own profile updated" }).orFail();
  assert.deepEqual(history.details.before, { firstName: "Test" });
  assert.deepEqual(history.details.after, { firstName: "Updated" });
  const endpoint = "https://example.test/push";
  const subscriptionPath = "/api/parent/push-subscription";
  assert.equal((await request(subscriptionPath, "POST", { endpoint, keys: { p256dh: "test", auth: "test" } }, cookie)).status, 204);
  assert.equal((await request(subscriptionPath, "DELETE", { endpoint }, cookie)).status, 204);
  const preferences = "/api/parent/notification-preferences";
  assert.equal((await request(preferences, "PATCH", { email: false }, cookie)).status, 200);
  assert.deepEqual((await (await request(preferences, "GET", undefined, cookie)).json()).data, { email: false, push: true });
});
