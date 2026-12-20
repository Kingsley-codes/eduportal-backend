import mongoose, { type Types } from "mongoose";
import Student from "../models/student.model.js";
import { ClassLevel, Department } from "../models/academics.model.js";

type Contact = {
  name: string;
  relationship: string;
  phone: string;
  email?: string;
  address?: string;
};

interface LegacyAdmission {
  _id: Types.ObjectId;
  status: "pending" | "approved" | "rejected";
  levelId: Types.ObjectId;
  departmentId?: Types.ObjectId | null;
  passwordHash?: string;
}

interface LegacyStudent {
  _id: Types.ObjectId;
  email: string;
  status: string;
  password?: string;
  class?: string;
  levelId?: Types.ObjectId;
  department?: string;
  contact?: Contact;
  secondContact?: Contact;
  emergencyContact?: Contact;
  admission?: LegacyAdmission;
}

interface LegacyApplication extends LegacyAdmission {
  email: string;
  firstName: string;
  lastName: string;
  address: string;
  phone?: string;
  dateOfBirth?: Date;
  gender?: string;
  previousSchool?: string;
  emergency: Contact;
  photo?: { publicId?: string; format?: string };
  studentId?: Types.ObjectId;
  createdAt: Date;
  updatedAt: Date;
}

async function legacyPlacement({ levelId, departmentId }: LegacyAdmission) {
  const [level, department] = await Promise.all([
    ClassLevel.findById(levelId).select("name").lean(),
    departmentId ? Department.findById(departmentId).select("name").lean() : null,
  ]);
  return {
    levelId,
    ...(level ? { class: level.name } : {}),
    ...(department ? { department: department.name } : {}),
  };
}

export async function migrateStudents() {
  await Student.createIndexes();
  for (const index of await Student.collection.indexes()) {
    const oldStudentNumber = index.name === "studentID_1" && index.unique && !index.sparse;
    const oldAdmissionIndex = Object.keys(index.key).some((key) => key.startsWith("admission."));
    if (index.name && (oldStudentNumber || oldAdmissionIndex)) {
      try {
        await Student.collection.dropIndex(index.name);
      } catch (error) {
        if (!(error instanceof mongoose.mongo.MongoServerError && error.code === 27))
          throw error;
      }
    }
  }

  const students = mongoose.connection.collection<LegacyStudent>(Student.collection.name);
  const nested = { "admission._id": { $exists: true } };
  for await (const student of students.find(nested)) {
    const { _id, admission } = student;
    if (!admission) continue;
    const registration = student.status === "pending" && !student.class && !student.password;
    const changes = registration
      ? {
          ...(await legacyPlacement(admission)),
          status: admission.status === "rejected" ? "expelled" : "pending",
          password: admission.passwordHash,
        }
      : {};
    await students.updateOne(
      { _id, "admission._id": admission._id },
      { $set: changes, $unset: { admission: "" } },
      { ignoreUndefined: true },
    );
  }

  const legacy = mongoose.connection.collection<LegacyApplication>("admissions");
  for await (const application of legacy.find()) {
    if (application.status === "approved") {
      if (application.studentId && application.emergency) {
        await students.updateOne(
          { _id: application.studentId, contact: { $exists: false }, emergencyContact: { $exists: false } },
          { $set: { contact: application.emergency } },
        );
      }
      continue;
    }
    if (await students.findOne({ email: application.email }, { projection: { _id: 1 } }))
      continue;

    await Student.collection.updateOne(
      { email: application.email },
      { $setOnInsert: {
        _id: application._id,
        email: application.email,
        firstName: application.firstName,
        lastName: application.lastName,
        address: application.address,
        phone: application.phone,
        dateOfBirth: application.dateOfBirth,
        gender: application.gender,
        previousSchool: application.previousSchool,
        contact: application.emergency,
        profilePhoto: application.photo,
        ...await legacyPlacement(application),
        password: application.passwordHash,
        status: application.status === "rejected" ? "expelled" : "pending",
        sessionVersion: 0,
        familyLinkRevision: 0,
        createdAt: application.createdAt,
        updatedAt: application.updatedAt,
        __v: 0,
      } },
      { upsert: true, ignoreUndefined: true },
    );
  }

  const archive = mongoose.connection.collection("studentcontactarchives");
  const legacyContacts = { emergencyContact: { $exists: true } };
  for await (const student of students.find(legacyContacts, {
    projection: { contact: 1, secondContact: 1, emergencyContact: 1 },
  })) {
    const { _id, contact, secondContact, emergencyContact } = student;
    const canPromote =
      emergencyContact?.name && emergencyContact.phone && emergencyContact.relationship;
    // Preserve displaced contacts without turning old guardian details into account links.
    if (
      (canPromote && (contact || secondContact)) ||
      (!canPromote && emergencyContact)
    ) {
      await archive.updateOne(
        { _id },
        {
          $setOnInsert: canPromote
            ? { contact, secondContact }
            : { incompleteContact: emergencyContact },
        },
        { upsert: true, ignoreUndefined: true },
      );
    }
    await students.updateOne(
      { _id, ...legacyContacts },
      canPromote
        ? {
            $set: { contact: emergencyContact },
            $unset: { emergencyContact: "", secondContact: "" },
          }
        : { $unset: { emergencyContact: "" } },
    );
  }
}
